"""Short effect controls never dispatch cadence; explicit off-state evidence is required."""

import sys
import unittest

from scripts.research.observations.native.short_effect_fixture import selection


class SelectionTests(unittest.TestCase):
    def test_closed_unchanged_only_and_exclusive_method(self):
        env = {
            "N11_SHORT_EFFECT_FIXTURE": "control",
            "N11_CADENCE_PRODUCER_REVISION": "a" * 40,
        }
        self.assertEqual(
            selection(env, "engineering-game-unchanged-cost-v2"), "control"
        )
        self.assertIsNone(selection({}, "production-admission"))
        for mode in ("production-admission", "engineering-game-action-cost-v2"):
            with self.assertRaises(ValueError):
                selection(env, mode)
        for extra in (
            {"N11_FAULT_CADENCE_FIXTURE": "stage_pacing"},
            {"N11_STAGE_OBSERVER_CONTRAST": "on"},
            {"N11_SHORT_EFFECT_FIXTURE": "different_dose"},
        ):
            with self.assertRaises(ValueError):
                selection(dict(env, **extra), "engineering-game-unchanged-cost-v2")


from types import SimpleNamespace
from unittest.mock import Mock, patch

from qualification.costs import test_action_cost as action_support
from scripts.research.observations.native.short_effect_fixture import ShortEffectSchedule


class DriverTests(unittest.TestCase):
    def fixture(self, condition):
        base = action_support.ActionCostDriverTests()
        base.setUp()
        self.addCleanup(base.doCleanups)
        self.enterContext(
            patch(
                "scripts.research.observations.native.short_effect_fixture.namespace",
                return_value={"device": 1, "inode": 2},
            )
        )
        d = base.driver
        d.__class__ = ShortEffectSchedule
        d.effect_condition = condition
        d.rows = []
        d.transitions = []
        d.next_read = 0
        d.on_request = d.off_request = d.on_ack = d.off_ack = None
        d.finished = False
        d.lease = None
        d.sampler_factory = action_support.Sampler

        def actor(peer):
            a = Mock()
            a.started = False
            a.stopped = False

            def start(budget):
                a.started = True

            def command(action):
                self.assertEqual(action, "stop")
                a.stopped = True

            def state():
                return {
                    "sequence": max(1, base.age // 100000000),
                    "observed_at_ns": 100000000000 + base.age,
                    "sleep_time_us": 50000 if a.started and not a.stopped else 0,
                    "started": a.started,
                    "fault_restored": a.stopped,
                    "failed": False,
                    "expired": False,
                }

            a.start.side_effect = start
            a.command.side_effect = command
            a.read_state.side_effect = state
            return a

        d.actors = {p: actor(p) for p in ("first", "second")}
        if condition == "host_contention":
            p = Mock()
            p.used = p.closed = p.restored = False
            p.manager = SimpleNamespace(children={}, handles={})
            p.lease = SimpleNamespace(journal=None)

            def start(budget):
                p.used = True

            def stop(budget):
                p.closed = p.restored = True
                p.lease.journal = {"state": "clean"}
                return True

            p.start.side_effect = start
            p.stop.side_effect = stop
            p.observe.side_effect = lambda: {
                "active_workers": 1,
                "worker_cpu_ns": max(0, base.age - 6000000000),
                "observed_at_ns": 100000000000 + base.age,
            }
            p.receipt.return_value = {}
            d.pressure = p
        else:
            d.pressure = None
        return base, d

    def test_fixed_off_on_off_windows_and_no_cadence_dispatch(self):
        for condition in ("control", "host_contention", "stage_pacing"):
            with self.subTest(condition=condition):
                base, d = self.fixture(condition)
                for age in range(3000000000, 17000000000, 50000000):
                    if base.tick(age):
                        break
                else:
                    self.fail("short effect schedule did not complete")
                self.assertTrue(d.finished)
                base.driver.local.dispatch.assert_not_called()
                self.assertEqual(d.completed_phases, ["baseline", "during", "restored"])
                side = base.events[-1]
                self.assertEqual(side["kind"], "n11_short_effect_result")
                self.assertEqual(side["method"], "n11-owned-short-effect-witness-2.0.0")
                self.assertEqual(
                    side["cpu_contract"], "process-cpu-clock-per-monotonic-elapsed-v1"
                )
                self.assertEqual(
                    [t["kind"] for t in side["transitions"]],
                    ["on_request", "on_ack", "off_request", "off_ack"],
                )
                self.assertEqual(side["transitions"][0]["script_age_ns"], 6000000000)
                self.assertEqual(side["transitions"][2]["script_age_ns"], 11000000000)
                self.assertLessEqual(len(side["rows"]), 192)
                self.assertTrue(
                    all(
                        r[2][2] == r[3][2] == 0
                        for r in side["rows"]
                        if r[0] >= 114000000000
                    )
                )
                schedule = next(
                    e for e in base.events if e["kind"] == "action_cost_schedule"
                )
                self.assertEqual(
                    (
                        schedule["actions"],
                        schedule["reserved_ns"],
                        schedule["journal_state"],
                    ),
                    (0, 0, "absent"),
                )
                base.doCleanups()

    def test_late_boundary_and_foreign_idle_state_stop(self):
        base, d = self.fixture("stage_pacing")
        base.tick(3000000000)
        d.actors["second"].read_state.side_effect = lambda: {
            "sequence": 1,
            "observed_at_ns": 103200000000,
            "sleep_time_us": 50000,
            "started": True,
            "fault_restored": False,
            "failed": False,
            "expired": False,
        }
        with self.assertRaises(ValueError):
            base.tick(3200000000)

    def test_missing_off_acknowledgement_cannot_start_recovery(self):
        base, d = self.fixture("stage_pacing")
        d.on_request = 106000000000
        d.on_ack = 106100000000
        d.off_request = 111000000000
        d.off_ack = None
        d.actors["first"].started = True
        with self.assertRaises(ValueError):
            base.tick(14000000000)


import os


@unittest.skipUnless(
    os.environ.get("N11_SHORT_EFFECT_NATIVE_TESTS") == "1",
    "finite Linux fixture opt-in",
)
class NativeShortTests(unittest.TestCase):
    def test_identical_idle_pipeline_and_actual_off_on_off_worker_receipts(self):
        import tempfile
        import time
        from pathlib import Path

        from qualification.test_fault_cadence_binding import (
            GENERATION,
            NativeFaultBindingTests,
        )
        from research.live_probe_control.capture.contained_capture import (
            GameCaptureContext,
        )
        from research.live_probe_control.control.contracts import Policy
        from research.live_probe_control.control.probe_transport import (
            EngineeringControl,
        )
        from research.live_probe_control.peers import peer_worker
        from scripts.research.native_runtime.cost.game_thread_fault import write_marker
        from scripts.research.observations.native.cadence_compatibility import read_trace
        from scripts.research.observations.native.fault_cadence_fixture import (
            child_main,
            intent,
            marker,
        )
        from scripts.research.observations.native.short_effect_fixture import METHOD

        self.assertEqual(
            Path(peer_worker.__file__).resolve(),
            Path(__file__).resolve().parents[3]
            / "research/live_probe_control/peers/peer_worker.py",
        )
        for condition in ("control", "host_contention", "stage_pacing"):
            with (
                self.subTest(condition=condition),
                tempfile.TemporaryDirectory() as root,
            ):
                info = Path(root).stat()
                config = EngineeringControl(
                    root,
                    Policy(
                        24,
                        60,
                        5_000_000_000,
                        3,
                        12_000_000_000,
                        1_000_000_000,
                        20,
                        100_000_000,
                    ),
                    info.st_dev,
                    info.st_ino,
                    GameCaptureContext(os.getppid(), 100, 11, 110, 12, 120, 1, 99),
                )
                bootstrap = {
                    "generation": vars(GENERATION),
                    "body": {"source": "isolated_game", "control": config.wire()},
                }

                def initialize(media, bootstrap, emit, config=config):
                    media.gst, media.pipeline = NativeFaultBindingTests.pipeline()
                    media.bootstrap = bootstrap
                    media.closed = False
                    media.offer = None
                    media.origin = time.monotonic_ns()
                    media.capture_lease = SimpleNamespace(
                        context=config.capture, healthy=Mock(return_value=True)
                    )

                def close(media):
                    media.closed = True
                    media.pipeline.set_state(media.gst.State.NULL)
                    return True

                def main(bootstrap=bootstrap, condition=condition, root=root):
                    media = peer_worker.PeerMedia(bootstrap, Mock())
                    try:
                        media.pipeline.set_state(media.gst.State.PLAYING)
                        media.poll()
                        self.assertEqual(
                            media._compat_stage.element.get_property("sleep-time"), 0
                        )
                        if condition == "stage_pacing":
                            for action, expected in (("start", 50000), ("stop", 0)):
                                write_marker(
                                    marker(
                                        root,
                                        vars(GENERATION),
                                        action,
                                        short_effect=True,
                                    ),
                                    intent(vars(GENERATION), action, short_effect=True),
                                )
                                media.poll()
                                time.sleep(0.2)
                                media.poll()
                                self.assertEqual(
                                    media._compat_stage.element.get_property(
                                        "sleep-time"
                                    ),
                                    expected,
                                )
                        else:
                            time.sleep(0.2)
                            media.poll()
                        self.assertTrue(media.close())
                        receipt = read_trace(root, vars(GENERATION))
                        self.assertEqual(receipt["method"], METHOD)
                        self.assertEqual(receipt["samples"], [])
                        self.assertEqual(receipt["fault_restoration"], "verified")
                        self.assertIs(
                            receipt["worker_fault_applied"], condition == "stage_pacing"
                        )
                        return 0
                    finally:
                        media.close()

                env = {
                    "N11_SHORT_EFFECT_FIXTURE": condition,
                    "N11_CADENCE_PRODUCER_REVISION": "a" * 40,
                    "N10_BROWSER_ACCEPTANCE_MODE": "engineering-game-unchanged-cost-v2",
                }
                with (
                    patch.dict(os.environ, env),
                    patch.object(sys, "argv", ["fixture", "--dedicated-peer-worker"]),
                    patch.object(peer_worker.PeerMedia, "__init__", initialize),
                    patch.object(peer_worker.PeerMedia, "poll", lambda media: None),
                    patch.object(peer_worker.PeerMedia, "close", close),
                    patch.object(peer_worker, "main", main),
                ):
                    self.assertEqual(child_main(short_effect=True), 0)
