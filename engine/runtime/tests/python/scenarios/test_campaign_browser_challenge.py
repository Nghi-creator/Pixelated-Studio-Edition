"""Offline lifecycle proposal at CampaignExecutor.run; no delivery or observation export."""

import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

from research.scenario_harness import campaign
from research.scenario_harness.camera_runtime import Availability, WorkloadDeclaration
from research.scenario_harness.runner import ScenarioRunner
from research.tracing.camera_trace_control import PeerRecordingControl
from scenarios.test_scenario_campaign import plan
from scenarios.test_scenario_export import declaration, unpack
from scenarios.test_scenario_harness import Clock, Runtime


class FakeChannel:
    """One owned session; delivery metadata comes from the channel, outside the reply."""

    def __init__(self, binding):
        self.binding = binding
        self.pending = None
        self.issued = None
        self.completion = None

    def issue(self, peer, offset):
        if self.issued is not None:
            raise ValueError("single-use challenge")
        self.issued = offset
        self.pending = (peer, peer["pipeline"])
        return self.binding

    def receive(self, sender, current_peer, phase, echo, sample_bounds, offset):
        owner, self.pending = self.pending, None
        if owner is None:
            return False
        peer, pipeline = owner
        if (
            sender is not peer
            or current_peer is not peer
            or current_peer["pipeline"] is not pipeline
        ):
            return False
        if phase != "healthy" or echo != self.binding or offset <= self.issued:
            return False
        self.completion = (offset, sample_bounds)
        return True

    def close(self):
        self.pending = None


class CampaignChallengeTests(unittest.TestCase):
    def exercise(self, mode, directory):
        schedule = plan()
        trial = schedule["trials"][0]
        # Fixed synthetic nonce and two unrelated native clock origins.
        channel = FakeChannel(
            (trial["run_id"], trial["source_id"], "healthy", "nonce-1")
        )
        clock = Clock()
        clock.value = 800_000_000_000
        control = Mock(spec=PeerRecordingControl)
        peer = {"stage_trace": control, "pipeline": object()}
        camera = SimpleNamespace(
            peers={"p": peer},
            N5_WORKLOAD_DECLARATION=WorkloadDeclaration("workload-1", 7, "26.4.0"),
        )
        replies = []
        browser_bounds = (450, 680)

        class BrowserRuntime(Runtime):
            frozen_recordings = ()

            def preflight(self, run_plan, budget):
                return Availability(
                    "available", None, tuple(declaration(run_plan)["runtime"].items())
                )

            def start_recording(self, phase, budget):
                super().start_recording(phase, budget)
                self.phase = phase

            def wait_until(self, deadline, budget):
                super().wait_until(deadline, budget)
                phase = getattr(self, "phase", None)
                offset = budget.timeline.offset()
                if phase == "healthy" and channel.issued is None:
                    self.echo = channel.issue(camera.peers["p"], offset)
                elif (
                    phase == "healthy"
                    and channel.pending is not None
                    and mode not in ("timeout", "late")
                ):
                    echo = self.echo
                    if mode == "wrong_trial":
                        echo = ("run-2", *echo[1:])
                    if mode == "wrong_phase":
                        echo = (*echo[:2], "recovery", echo[3])
                    if mode == "reconnect":
                        camera.peers["p"] = dict(peer)
                    if mode == "replaced_pipeline":
                        peer["pipeline"] = object()
                    sender = object() if mode == "wrong_peer" else peer
                    for _ in range(2 if mode == "replay" else 1):
                        replies.append(
                            channel.receive(
                                sender,
                                camera.peers["p"],
                                phase,
                                echo,
                                browser_bounds,
                                offset,
                            )
                        )
                elif phase == "degraded" and mode == "late" and not replies:
                    replies.append(
                        channel.receive(
                            peer,
                            camera.peers["p"],
                            phase,
                            self.echo,
                            browser_bounds,
                            offset,
                        )
                    )

            def finish_recording(self, phase, budget):
                super().finish_recording(phase, budget)
                if phase == "healthy":
                    channel.close()

        runtime = BrowserRuntime(clock)
        runtime.control = control
        original_manifest = campaign.manifest_for

        def synthetic_manifest(*args):
            return {**original_manifest(*args), "provenance": "synthetic"}

        def fake_clock_runner(lease, adapter, cancelled):
            return ScenarioRunner(lease, adapter, clock, cancelled)

        with (
            patch.object(campaign, "ScenarioRunner", side_effect=fake_clock_runner),
            patch.object(campaign, "manifest_for", side_effect=synthetic_manifest),
        ):
            index = campaign.CampaignExecutor(
                camera, directory, runtime_factory=lambda *_: runtime
            ).run(schedule)
        self.assertEqual(index["state"], "finished")
        archive = directory / schedule["campaign_id"] / index["trials"][0]["file_name"]
        result = json.loads(unpack(archive.read_bytes())["experiment-result.json"])
        healthy = next(p for p in result["phases"] if p["phase"] == "healthy")
        self.assertEqual(healthy["state"], "complete")
        self.assertLessEqual(healthy["start_ns"], channel.issued)
        self.assertLess(channel.issued, healthy["end_ns"])
        self.assertIsNone(channel.pending)
        self.assertNotIn("observation_window", {r["role"] for r in result["artifacts"]})
        if mode in ("matched", "replay"):
            received, native_bounds = channel.completion
            self.assertLess(channel.issued, received)
            self.assertLessEqual(received, healthy["end_ns"])
            self.assertEqual(native_bounds, browser_bounds)
            self.assertEqual(replies, [True, False] if mode == "replay" else [True])
        else:
            self.assertIsNone(channel.completion)
            self.assertEqual(replies, [] if mode == "timeout" else [False])

    def test_campaign_healthy_challenge(self):
        for mode in (
            "matched",
            "wrong_trial",
            "wrong_peer",
            "wrong_phase",
            "replay",
            "reconnect",
            "replaced_pipeline",
            "timeout",
            "late",
        ):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as tmp:
                self.exercise(mode, Path(tmp))
