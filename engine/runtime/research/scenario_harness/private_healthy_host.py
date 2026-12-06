"""Local operator entry point. The caller supplies the already approved private plan."""

import hashlib
import json
import re
from pathlib import Path

from research.scenario_harness.campaign import CampaignExecutor, read_private
from research.scenario_harness.contracts import SECOND
from research.scenario_harness.manifest_export import json_bytes
from research.scenario_harness.output import write_atomic


class HealthyPhaseReceipt:
    def __init__(self, camera, peer, trial, browser_directory):
        self.camera = camera
        self.peer = peer
        self.identity = dict(run_id=trial["run_id"], source_id=trial["source_id"])
        self.browser_directory = browser_directory
        self.binding = None

    def open(self, start, end_target):
        self.start = start
        self.binding = self.camera.issue_browser_receipt(
            self.peer, **self.identity, phase="healthy",
            deadline_ns=min(end_target, start + 15 * SECOND),
        )

    def finish(self, end):
        archive = read_private(self.browser_directory / self.binding, "bundle.tar",
                               max_bytes=64 * 1024 * 1024)
        peers = tuple(self.camera.peers.values())
        if len(peers) != 1 or peers[0] is not self.peer:
            raise ValueError("private healthy peer replaced")
        result = self.camera.N5_RECEIPT.finish(
            self.peer, binding_id=self.binding, **self.identity, raw_bytes=archive,
            healthy_bounds_ns=(self.start, end),
        )
        self.binding = None
        if result is None:
            raise ValueError("healthy archive did not match runner custody")

    def cancel(self):
        if self.binding is not None:
            self.camera.N5_RECEIPT.finish(self.peer, binding_id=self.binding, **self.identity,
                                          raw_bytes=None, healthy_bounds_ns=(self.start, self.start))
            self.binding = None


class PrivateRunnerWitness(HealthyPhaseReceipt):
    """Detached evidence from the runner. This adapter never assigns real provenance."""

    def __init__(self, camera, peer, trial, browser_directory, declaration):
        super().__init__(camera, peer, trial, browser_directory)
        self.session = getattr(camera, "SESSION_ID", None)
        if (not isinstance(self.session, str) or not self.session.strip()
                or self.session == "default-session" or len(self.session) > 128):
            raise ValueError("explicit camera signaling session required")
        if declaration["provenance"] != "synthetic":
            raise ValueError("only synthetic runner preflight is enabled")
        # Freeze the independently created campaign declaration before the phase opens.
        self.declaration = json_bytes(declaration)
        if declaration["workload_id"] != "workload-1202" or declaration["seed"] != 7:
            raise ValueError("approved native workload and seed required")
        self.native_source = getattr(camera, "private_native_execution", None)
        if not callable(self.native_source):
            raise ValueError("private launcher capability required")
        self.execution = self.native_source()
        if (not isinstance(self.execution, dict) or self.execution.get("sessionId") != self.session
                or self.execution.get("manifestId") != "frozen-bubble"
                or self.execution.get("packageName") != "frozen-bubble"
                or self.execution.get("executable") != "/usr/games/frozen-bubble"
                or self.execution.get("args") != ["--fullscreen"]
                or self.execution.get("packageVersion") != "2.212-13+b1"
                or not re.fullmatch(r"[a-f0-9]{64}", self.execution.get("executableSha256", ""))
                or not re.fullmatch(r"[a-f0-9-]{36}", self.execution.get("launchId", ""))):
            raise ValueError("approved native execution required")
        self.execution = json_bytes(self.execution)

    def check_execution(self):
        if self.camera.SESSION_ID != self.session or json_bytes(self.native_source()) != self.execution:
            raise ValueError("native execution ended or changed")

    def open(self, start, end_target):
        self.check_execution()
        super().open(start, end_target)

    def finish(self, end):
        binding = self.binding
        directory = self.camera.N5_RECEIPT.runner_directory
        issued = json.loads(read_private(directory, f"receipt-{binding}-challenge_issued.json"))
        challenge = dict(bindingId=binding, peerId=issued["peer_id"], offerHash=issued["offer_hash"])
        trial = dict(runId=self.identity["run_id"], sourceId=self.identity["source_id"],
                     phase="healthy", challenge=challenge)
        phase = read_private(self.browser_directory / binding, "acquisition.json",
                             max_bytes=64 * 1024 * 1024)
        phase_digest = hashlib.sha256(phase).hexdigest()
        writer = json.loads(read_private(self.browser_directory / binding, "browser-capture.json"))
        if writer.get("challenge") != challenge or writer.get("phaseSha256") != phase_digest:
            raise ValueError("retained private phase disagrees with writer digest")
        acquisition = json.loads(phase)
        if (self.camera.SESSION_ID != self.session or acquisition.get("sessionId") != self.session
                or acquisition.get("trial") != trial
                or acquisition.get("version") != "pixelated-private-healthy-acquisition-v1"):
            raise ValueError("private phase disagrees with camera session or runner issuance")
        if not acquisition.get("browser") or any(row.get("gameId") != "frozen-bubble"
                                                  for row in acquisition["browser"]):
            raise ValueError("player game differs from native execution")
        self.check_execution()
        super().finish(end)
        completion = json.loads(read_private(directory, f"receipt-{binding}-completion_observed.json"))
        self.check_execution()
        record = dict(schema_version="n11-private-runner-witness-v2", native_execution=json.loads(self.execution),
                      provenance="synthetic_preflight",
                      camera_session=self.session, trial=trial, declaration=json.loads(self.declaration),
                      phase_sha256=phase_digest, bundle_sha256=completion["bundle_sha256"],
                      issued_ns=issued["issued_ns"], deadline_ns=issued["deadline_ns"],
                      received_ns=completion["received_ns"], healthy_bounds_ns=completion["healthy_bounds_ns"],
                      receiver_socket_id=completion["receiver_socket_id"])
        write_atomic(directory / f"receipt-{binding}-runner_witness.json", json_bytes(record), create_only=True)


def run_private_healthy(camera, directory, approved_plan, browser_directory, *, runtime_factory=None,
                        cancelled=lambda: False):
    # No live exporter has an accepted private-phase mapping. Never run the
    # proposal on the normal camera service or infer provenance from a TAR.
    if runtime_factory is None:
        raise ValueError("private acquisition mapping is synthetic-preflight only")
    if camera.N5_RECEIPT is None or camera.N5_RECEIPT.runner_directory != Path(directory):
        raise ValueError("private runner receipt directory required")

    def receipt(peer, trial, declaration):
        return PrivateRunnerWitness(camera, peer, trial, Path(browser_directory), declaration)
    return CampaignExecutor(camera, directory, cancelled, runtime_factory).run(
        approved_plan, healthy_receipt=receipt, synthetic_preflight=True,
    )
