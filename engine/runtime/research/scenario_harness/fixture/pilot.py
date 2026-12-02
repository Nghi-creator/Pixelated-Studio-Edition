"""Explicit three-case engineering execution; imports never submit a request."""
import hashlib
import json
import os
from pathlib import Path
import sys

from research.scenario_harness.campaign_plan import decode
from research.scenario_harness.manifest_export import json_bytes
from research.scenario_harness.output import write_atomic, MAX_BUNDLE_BYTES

SCENARIOS = ("healthy", "host_contention", "render_capture_slowdown")


def decode_pilot(data, digest):
    if "sha256:" + hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("reviewed plan bytes changed")
    value = decode(data)
    if (value["workload_id"], value["seed"]) != ("workload-1201", 7) or value["host_workers"] not in (1, 2):
        raise ValueError("exact fixture source and dose required")
    if tuple(t["scenario"] for t in value["trials"]) != SCENARIOS or any(
        t["assignment"] != "engineering" or t["repeat_index"] != 1 for t in value["trials"]
    ):
        raise ValueError("exact three-case engineering schedule required")
    return value


def read_index(directory, plan):
    path = Path(directory) / "campaign-index.json"
    if path.is_symlink() or path.stat().st_size > 65536:
        raise ValueError("bounded regular campaign index required")
    value = json.loads(path.read_bytes())
    if type(value) is not dict:
        raise ValueError("campaign index object required")
    if (value.get("campaign_id"), value.get("plan_sha256")) != (
        plan["campaign_id"], hashlib.sha256(json_bytes(plan)).hexdigest()
    ):
        raise ValueError("export belongs to a different plan")
    rows = value.get("trials")
    if type(rows) is not list or len(rows) > 3:
        raise ValueError("invalid trial count")
    for row, trial in zip(rows, plan["trials"]):
        if type(row) is not dict or (row.get("run_id"), row.get("source_id")) != (trial["run_id"], trial["source_id"]):
            raise ValueError("trial identity changed")
    return value


def verify_exports(directory, plan):
    directory = Path(directory)
    index = read_index(directory, plan)
    if index["state"] != "finished" or len(index["trials"]) != 3:
        raise ValueError("campaign did not finish all three slots")
    for row in index["trials"]:
        if row.get("status") != "exported" or row.get("file_name") != row["run_id"] + ".tar.gz":
            raise ValueError("exact exported trial file required")
        path = directory / row["file_name"]
        if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= MAX_BUNDLE_BYTES:
            raise ValueError("bounded regular export required")
        data = path.read_bytes()
        if len(data) != row.get("bytes") or hashlib.sha256(data).hexdigest() != row.get("sha256"):
            raise ValueError("export bytes changed")
    return index


class PilotExecution:
    def __init__(self, plan, directory, plan_path):
        self.plan, self.directory, self.plan_path = plan, Path(directory), Path(plan_path)
        self.started = False
        self.deadline = None
        self.cancelled_at = None
        self.reason = None
        self.finished = False

    def submit(self, now):
        if self.started:
            raise ValueError("pilot cannot be submitted twice")
        from research.scenario_harness.campaign_cli import main
        if main(["submit", "--directory", str(self.directory), "--plan", str(self.plan_path)]) != 0:
            raise ValueError("existing campaign submission failed")
        self.started = True
        self.deadline = now + 480

    def cancel(self, now, reason):
        if self.started and not self.finished and self.cancelled_at is None:
            write_atomic(self.directory / "cancel.json", b'{"cancel":true}\n')
            self.cancelled_at, self.reason = now, reason

    def poll(self, now):
        if not self.started:
            raise ValueError("pilot has not been submitted")
        if now >= self.deadline:
            self.cancel(now, "pilot_deadline")
        if (self.directory / "service-error.json").exists():
            self.cancel(now, "campaign_service_failed")
        try:
            index = read_index(self.directory / self.plan["campaign_id"], self.plan)
        except FileNotFoundError:
            index = None
        except (OSError, ValueError, KeyError, TypeError):
            self.cancel(now, "invalid_campaign_index")
            index = None
        if index is not None and index.get("state") != "running":
            try:
                verify_exports(self.directory / self.plan["campaign_id"], self.plan)
                completed = self.cancelled_at is None
            except (OSError, ValueError, KeyError, TypeError):
                completed = False
            self.finished = True
            return dict(state="available" if completed else "unavailable",
                        reason=None if completed else self.reason or "campaign_incomplete",
                        campaign_index=index, acquisition_outcome_uncertain=not completed)
        if self.cancelled_at is not None and now - self.cancelled_at >= 12:
            return dict(state="unavailable", reason=self.reason, acquisition_outcome_uncertain=True)
        return None


def main():
    if (sys.argv[1:] != ["--execute-reviewed-pilot"] or
        os.environ.get("N11_N5_FIXTURE_PILOT") != "1" or
        os.environ.get("N11_N5_FIXTURE_PREFLIGHT") == "1"):
        raise ValueError("explicit exclusive pilot invocation required")
    path = Path("/n5/input/plan.json")
    if path.is_symlink() or path.stat().st_size > 65536:
        raise ValueError("bounded reviewed plan required")
    plan = decode_pilot(path.read_bytes(), os.environ.get("N11_N5_PLAN_SHA256"))
    from research.scenario_harness.camera_runtime import cpu_allocation
    if cpu_allocation() != plan["host_workers"]:
        raise ValueError("reviewed CPU allocation changed")
    from research.scenario_harness.fixture.preflight import run_fixture
    return run_fixture(PilotExecution(plan, "/n5/control", path))


if __name__ == "__main__":
    raise SystemExit(main())
