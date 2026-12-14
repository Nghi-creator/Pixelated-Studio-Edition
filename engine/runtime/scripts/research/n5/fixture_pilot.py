"""Validate or execute one explicitly reviewed three-case fixture pilot."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import signal
import shutil
import subprocess
import sys

PRODUCER = Path(__file__).resolve().parents[5]
sys.path.insert(0, str(PRODUCER / "engine/runtime"))
from research.scenario_harness.fixture.pilot import decode_pilot, verify_exports
from research.scenario_harness.fixture.readiness import same_cpu_budget


def read_bounded(path, maximum):
    path = Path(path)
    if path.is_symlink() or not path.is_file() or path.stat().st_size > maximum:
        raise ValueError("bounded regular input required")
    return path.read_bytes()


def check_sources(review):
    sources = review.get("source_sha256")
    if type(sources) is not dict or not 1 <= len(sources) <= 256:
        raise ValueError("source review required")
    required = set((PRODUCER / "engine/runtime/research/scenario_harness").rglob("*.py"))
    required.update((PRODUCER / "engine/runtime/research/tracing").rglob("*.py"))
    required.update([Path(__file__).resolve(), PRODUCER / "engine/runtime/camera.py",
                     PRODUCER / "engine/runtime/research/scenario_harness/fixture/relay.cjs"])
    if not required.issubset({Path(p) for p in sources}):
        raise ValueError("execution source pins missing")
    for name, expected in sources.items():
        if "sha256:" + hashlib.sha256(read_bounded(name, 2 * 1024 * 1024)).hexdigest() != expected:
            raise ValueError("reviewed source changed")


def reviewed_cpus(plan, review):
    cpus = review.get("runtime_cpus", 2)
    if type(cpus) is not int or cpus not in (1, 2) or cpus != plan["host_workers"]:
        raise ValueError("reviewed allocation and worker count must match")
    if cpus == 1 and review.get("profile") != "one_cpu_one_worker_v1":
        raise ValueError("single-core profile needs explicit review")
    return cpus


def load_review(plan_path, review_path, execute):
    review = json.loads(read_bounded(review_path, 1024 * 1024))
    witness_case = isinstance(review, dict) and review.get("execution_mode") == "contention_witness_case_v1"
    if type(review) is not dict or review.get("maximum_acquisitions") != (1 if witness_case else 3):
        raise ValueError("bounded three-case review required")
    data = read_bounded(plan_path, 65536)
    plan = decode_pilot(data, review.get("plan_sha256"), witness_case=witness_case)
    if witness_case and (review.get("cpu_quota_us"), review.get("cpu_period_us")) != (100000, 100000):
        raise ValueError("explicit witness budget required")
    if witness_case:
        expected = {"slot-1": "control", "slot-2": "load", "slot-3": "load", "slot-4": "control"}
        if (not re.fullmatch(r"sha256:[0-9a-f]{64}", review.get("parent_study_sha256", "")) or
            review.get("slot_id") not in expected or review.get("condition") != expected[review["slot_id"]] or
            (plan["trials"][0]["scenario"] == "healthy") != (review["condition"] == "control")):
            raise ValueError("exact parent study slot required")
    reviewed_cpus(plan, review)
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", review.get("runtime_image", "")):
        raise ValueError("immutable reviewed image required")
    check_sources(review)
    if execute and (review.get("acquisition_authority") is not True or
                    review.get("state") != "reviewed_for_execution"):
        raise ValueError("exact execution review is still pending")
    return plan, review, data


def initialize_volume(command, volume, image):
    # Docker seeds ownership from this image's private control directory.
    # Verify it as the measurement UID; no root initializer is needed.
    command(["run", "--rm", "--network", "none", "--user", "10001:10001",
             "--memory", "128m", "--pids-limit", "32", "--cap-drop", "ALL",
             "--security-opt", "no-new-privileges", "--read-only",
             "--mount", f"type=volume,source={volume},target=/n5/control",
             "--entrypoint", "python3", image, "-c",
             "import os,stat; p='/n5/control'; s=os.stat(p); assert (s.st_uid,s.st_gid,stat.S_IMODE(s.st_mode))==(10001,10001,0o700); assert not os.listdir(p)"], check=True)


def run(plan, review, data, output):
    witness_case = review.get("execution_mode") == "contention_witness_case_v1"
    output.mkdir(mode=0o700)
    plan_copy = output / "reviewed-plan.json"
    plan_copy.write_bytes(data)
    plan_copy.chmod(0o444)  # Readable by container UID; host parent stays private.
    (output / "review.json").write_text(json.dumps(review, indent=2) + "\n")
    docker = shutil.which("docker") or "/Applications/Docker.app/Contents/Resources/bin/docker"
    suffix = secrets.token_hex(8)
    name, network = "n11-n5-pilot-" + suffix, "n11-n5-pilot-internal-" + suffix
    volume = "n11-n5-pilot-data-" + suffix
    result = dict(state="unavailable", acquisition_outcome="not_started",
                  scientific_acceptance=False, campaign_submitted=False)
    network_created = False
    volume_created = False
    attempted = False
    previous_signals = {number: signal.getsignal(number) for number in (signal.SIGTERM, signal.SIGINT)}
    cleaning_up = False
    interruption_raised = False
    def interrupted(*_):
        nonlocal interruption_raised
        result["interrupted"] = True
        if not cleaning_up and not interruption_raised:
            interruption_raised = True
            raise KeyboardInterrupt
    environment = dict(os.environ, PIXELATED_ENGINE_TOKEN=secrets.token_hex(24),
                       N11_N5_PLAN_SHA256=review["plan_sha256"])
    def command(args, **kwargs):
        return subprocess.run([docker, *args], capture_output=True, timeout=20, **kwargs)
    for number in previous_signals:
        signal.signal(number, interrupted)
    try:
        command(["image", "inspect", review["runtime_image"]], check=True)
        command(["volume", "create", volume], check=True)
        volume_created = True
        initialize_volume(command, volume, review["runtime_image"])
        command(["network", "create", "--internal", network], check=True)
        network_created = True
        cpu_args = (["--cpu-period", "100000", "--cpu-quota", "100000"] if witness_case
                    else ["--cpus", str(reviewed_cpus(plan, review))])
        invocation = [docker, "run", "--name", name, "--init", "--network", network,
            "--user", "10001:10001", *cpu_args, "--memory", "768m", "--pids-limit", "256",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--read-only",
            "--tmpfs", "/tmp:rw,noexec,nosuid,size=64m",
            "--tmpfs", "/tmp/.X11-unix:rw,noexec,nosuid,mode=1777,size=1m",
            "--mount", f"type=volume,source={volume},target=/n5/control",
            "--tmpfs", "/run/pixelated:rw,noexec,nosuid,uid=10001,gid=10001,mode=0700,size=16m",
            "--mount", f"type=bind,source={PRODUCER},target=/opt/repo,readonly",
            "--mount", f"type=bind,source={plan_copy.resolve()},target=/n5/input/plan.json,readonly",
            "--workdir", "/opt/repo/engine/runtime", "--env", "PIXELATED_ENGINE_TOKEN",
            "--env", "N11_N5_PLAN_SHA256", "--env", "N11_N5_FIXTURE_PILOT=1",
            "--env", "N11_N5_WITNESS_CASE=" + ("1" if witness_case else "0"),
            "--entrypoint", "node", review["runtime_image"],
            "/opt/repo/engine/runtime/research/scenario_harness/fixture/relay.cjs"]
        (output / "invocation.json").write_text(json.dumps(invocation, indent=2) + "\n")
        attempted = True
        result.update(campaign_submitted=None, acquisition_outcome="unresolved")
        with (output / "runtime.log").open("xb") as log:
            completed = subprocess.run(invocation, env=environment, stdout=log,
                                       stderr=subprocess.STDOUT, timeout=300 if witness_case else 600)
        result["container_exit_code"] = completed.returncode
    except (KeyboardInterrupt, OSError, ValueError, subprocess.SubprocessError) as error:
        result["reason"] = type(error).__name__
    finally:
        cleaning_up = True
        if attempted:
            try:
                stopped = subprocess.run([docker, "stop", "--time", "15", name],
                                         capture_output=True, timeout=25)
                result["stop_confirmed"] = stopped.returncode == 0
            except (OSError, subprocess.SubprocessError) as error:
                result.update(stop_confirmed=False, reason=type(error).__name__)
            try:
                destination = output / "exports"
                destination.mkdir()
                copied = subprocess.run([docker, "cp", name + ":/n5/control/.", str(destination)],
                                        capture_output=True, timeout=30)
                result["outputs_retained"] = copied.returncode == 0
                log = read_bounded(output / "runtime.log", 8 * 1024 * 1024).decode(errors="replace")
                reports = [json.loads(line.removeprefix("N11_FIXTURE_PILOT ")) for line in
                           log.splitlines() if line.startswith("N11_FIXTURE_PILOT ")]
                if len(reports) == 1:
                    result["fixture"] = reports[0]
                    result["campaign_submitted"] = reports[0].get("campaign_submitted", False)
                if (result.get("container_exit_code") == 0 and result.get("stop_confirmed") and
                    not result.get("interrupted") and
                    result.get("outputs_retained") and len(reports) == 1 and
                    reports[0].get("state") == "available" and
                    same_cpu_budget(reports[0].get("cpu_budget_start"), reports[0].get("cpu_budget_end")) and
                    reports[0].get("owned_setup_children_exited") is True):
                    verify_exports(destination / plan["campaign_id"], plan)
                    check_sources(review)
                    result.update(state="exported", acquisition_outcome="single_export_verified" if witness_case else "three_exports_verified")
            except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
                result["reason"] = type(error).__name__
        try:
            removed = command(["rm", "--force", name]) if attempted else None
            result["container_removed"] = not attempted or removed.returncode == 0
        except (OSError, subprocess.SubprocessError):
            result["container_removed"] = False
        try:
            removed = command(["network", "rm", network]) if network_created else None
            result["private_network_removed"] = not network_created or removed.returncode == 0
        except (OSError, subprocess.SubprocessError):
            result["private_network_removed"] = False
        # Failed or uncertain acquisitions keep their volume for evidence
        # recovery even if the host copy is incomplete. Never silently discard it.
        if volume_created and attempted and result["state"] != "exported":
            result.update(volume_removed=False, retained_volume=volume)
        else:
            try:
                removed = command(["volume", "rm", volume]) if volume_created else None
                result["volume_removed"] = not volume_created or removed.returncode == 0
            except (OSError, subprocess.SubprocessError):
                result["volume_removed"] = False
            if not result["volume_removed"]:
                result["retained_volume"] = volume
        if not result["container_removed"] or not result["private_network_removed"]:
            result["state"] = "unavailable"
        if result["state"] == "exported" and not result["volume_removed"]:
            result["state"] = "unavailable"
        if result.get("interrupted"):
            result["state"] = "unavailable"
        try:
            (output / "result.json").write_text(json.dumps(result, indent=2) + "\n")
        finally:
            for number, handler in previous_signals.items():
                signal.signal(number, handler)
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--validate-only", action="store_true")
    mode.add_argument("--execute-reviewed-pilot", action="store_true")
    parser.add_argument("--plan", type=Path, required=True)
    parser.add_argument("--review", type=Path, required=True)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args(argv)
    try:
        plan, review, data = load_review(args.plan, args.review, args.execute_reviewed_pilot)
        if args.validate_only:
            print(json.dumps(dict(state="validated", trials=len(plan["trials"]), acquisitions_started=0,
                                  execution_authorized=review.get("acquisition_authority") is True)))
            return 0
        if args.output is None:
            raise ValueError("exclusive output directory required")
        result = run(plan, review, data, args.output)
        print(json.dumps(result, indent=2))
        return 0 if result["state"] == "exported" else 1
    except (OSError, ValueError, KeyError, TypeError):
        print("error: pilot inputs are unavailable, changed or not reviewed", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
