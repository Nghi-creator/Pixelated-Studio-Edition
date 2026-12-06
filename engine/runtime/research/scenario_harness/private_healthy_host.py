"""Local operator entry point. The caller supplies the already approved private plan."""

from pathlib import Path

from research.scenario_harness.campaign import CampaignExecutor, read_private
from research.scenario_harness.contracts import SECOND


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


def run_private_healthy(camera, directory, approved_plan, browser_directory, *, runtime_factory=None,
                        cancelled=lambda: False):
    # No live exporter has an accepted private-phase mapping. Never run the
    # proposal on the normal camera service or infer provenance from a TAR.
    if runtime_factory is None:
        raise ValueError("private acquisition mapping is synthetic-preflight only")
    if camera.N5_RECEIPT is None or camera.N5_RECEIPT.runner_directory != Path(directory):
        raise ValueError("private runner receipt directory required")

    def receipt(peer, trial):
        return HealthyPhaseReceipt(camera, peer, trial, Path(browser_directory))
    return CampaignExecutor(camera, directory, cancelled, runtime_factory).run(
        approved_plan, healthy_receipt=receipt, synthetic_preflight=True,
    )
