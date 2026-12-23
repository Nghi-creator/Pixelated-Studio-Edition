"""Run one bounded, private N5 setup preflight. This command cannot submit trials."""

import argparse
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--single-core", action="store_true", help="read-only one-CPU/one-worker availability check")
    args = parser.parse_args()
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", args.image):
        parser.error("explicit immutable image ID required")
    docker = shutil.which("docker") or "/Applications/Docker.app/Contents/Resources/bin/docker"
    producer = Path(__file__).resolve().parents[5]
    args.output.mkdir(mode=0o700)
    suffix = secrets.token_hex(8)
    name, network = "n11-n5-preflight-" + suffix, "n11-n5-internal-" + suffix
    result = dict(state="unavailable", reason="setup_failed", acquisitions=0)
    started = time.monotonic()
    environment = dict(os.environ, PIXELATED_ENGINE_TOKEN=secrets.token_hex(24))
    def command(parts, **kwargs):
        return subprocess.run([docker, *parts], check=True, timeout=20, capture_output=True, **kwargs)
    network_created = False
    try:
        command(["image", "inspect", args.image])
        command(["network", "create", "--internal", network])
        network_created = True
        invocation = [docker, "run", "--name", name, "--init", "--network", network,
            "--user", "10001:10001", "--cpus", "1" if args.single_core else "2", "--memory", "768m", "--pids-limit", "256",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--read-only",
            "--tmpfs", "/tmp:rw,noexec,nosuid,size=64m",
            "--tmpfs", "/tmp/.X11-unix:rw,noexec,nosuid,mode=1777,size=1m",
            "--tmpfs", "/n5/control:rw,noexec,nosuid,uid=10001,gid=10001,mode=0700,size=16m",
            "--tmpfs", "/run/pixelated:rw,noexec,nosuid,uid=10001,gid=10001,mode=0700,size=16m",
            "--mount", f"type=bind,source={producer},target=/opt/repo,readonly",
            "--workdir", "/opt/repo/engine/runtime", "--env", "PIXELATED_ENGINE_TOKEN",
            "--env", "N11_N5_FIXTURE_PREFLIGHT=1", "--env", "N11_N5_FIXTURE_SINGLE_CORE=" + ("1" if args.single_core else "0"), "--entrypoint", "node", args.image,
            "/opt/repo/engine/runtime/research/scenario_harness/fixture/relay.cjs"]
        # Environment keys, not credential values, appear in the recorded invocation.
        (args.output / "invocation.json").write_text(json.dumps(invocation, indent=2) + "\n")
        with (args.output / "runtime.log").open("xb") as log:
            try:
                process = subprocess.run(invocation, env=environment, stdout=log, stderr=subprocess.STDOUT, timeout=60)
                result["container_exit_code"] = process.returncode
            except subprocess.TimeoutExpired:
                result["reason"] = "outer_preflight_deadline"
        log_path = args.output / "runtime.log"
        if log_path.stat().st_size <= 8 * 1024 * 1024:
            reports = [line.removeprefix("N11_FIXTURE_PREFLIGHT ") for line in log_path.read_text(errors="replace").splitlines() if line.startswith("N11_FIXTURE_PREFLIGHT ")]
            if len(reports) == 1:
                result["preflight"] = json.loads(reports[0])
                if result["preflight"]["state"] == "available" and result.get("container_exit_code") == 0:
                    result.update(state="available", reason=None)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        result["reason"] = type(error).__name__
    finally:
        # Graceful stop first. A forced teardown is not presented as live restoration.
        subprocess.run([docker, "stop", "--time", "15", name], capture_output=True, timeout=25)
        removed = subprocess.run([docker, "rm", "--force", name], capture_output=True, timeout=20)
        result["container_removed"] = removed.returncode == 0
        if network_created:
            removed_network = subprocess.run([docker, "network", "rm", network], capture_output=True, timeout=20)
            result["private_network_removed"] = removed_network.returncode == 0
        else:
            result["private_network_removed"] = True
        result["elapsed_seconds"] = time.monotonic() - started
        result["acquisition_authority"] = False
        result["empirical_acceptance"] = False
        (args.output / "result.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result, indent=2))
    return 0 if result["state"] == "available" and result["container_removed"] and result["private_network_removed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
