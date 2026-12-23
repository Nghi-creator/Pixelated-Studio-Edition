"""Closed launch selection and existing action schedule with independent fault cleanup."""

import os
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from scripts.research.observations.native.fault_cadence_fixture import (
    METHOD,
    FaultCadenceSchedule,
    RemotePacing,
    peer_subprocess_proxy,
    selection,
)

from qualification.costs import test_action_cost as action_support


class FaultFixtureTests(unittest.TestCase):
    def test_closed_selection_refuses_production_mixed_flags_and_old_modes(self):
        self.assertIsNone(selection({}, "production-admission"))
        with self.assertRaisesRegex(ValueError, "retired short-effect fixture"):
            selection({"N11_SHORT_EFFECT_FIXTURE": "control"}, "engineering-game-unchanged-cost-v2")
        env = {
            "N11_FAULT_CADENCE_FIXTURE": "host_contention",
            "N11_CADENCE_PRODUCER_REVISION": "a" * 40,
        }
        self.assertEqual(
            selection(env, "engineering-game-action-cost-v2"), "host_contention"
        )
        for mode in (
            "production-admission",
            "engineering-game-action-cost",
            "engineering-n11-paired-observation",
        ):
            with self.assertRaises(ValueError):
                selection(env, mode)
        for extra in (
            {"N11_STAGE_OBSERVER_CONTRAST": "on"},
            {"N11_CADENCE_COMPATIBILITY": "1"},
            {"N11_FAULT_CADENCE_FIXTURE": "more_workers"},
        ):
            with self.assertRaises(ValueError):
                selection(dict(env, **extra), "engineering-game-action-cost-v2")

    def test_launcher_preserves_filtered_environment_and_refuses_foreign_argv(self):
        env = {
            "N11_FAULT_CADENCE_FIXTURE": "stage_pacing",
            "N11_CADENCE_PRODUCER_REVISION": "a" * 40,
            "N10_BROWSER_ACCEPTANCE_MODE": "engineering-game-action-cost-v2",
        }
        with patch.dict(os.environ, env), patch("subprocess.Popen") as launch:
            proxy = peer_subprocess_proxy()
            original = {"PYTHONPATH": "."}
            proxy.Popen(
                [
                    sys.executable,
                    "-u",
                    "-m",
                    "research.live_probe_control.peers.peer_worker",
                    "--dedicated-peer-worker",
                ],
                env=original,
            )
            self.assertEqual(launch.call_args.kwargs["env"], dict(original, **env))
            self.assertEqual(original, {"PYTHONPATH": "."})
            with self.assertRaises(ValueError):
                proxy.Popen(["arbitrary"], env=original)

    def driver_fixture(self):
        support = action_support.ActionCostDriverTests()
        support.setUp()
        self.enterContext(
            patch(
                "scripts.research.observations.native.fault_cadence_fixture.namespace",
                return_value={"device": 1, "inode": 2},
            )
        )
        self.addCleanup(support.doCleanups)
        d = support.driver
        d.__class__ = FaultCadenceSchedule
        d.fault_condition = "host_contention"
        d.fault_rows = []
        d.lease = None
        d.fault_closed = d.cost_done = False
        d.next_fault_read = 0
        d.pending_until = 0
        d.stop_deadline = None
        d.sampler_factory = action_support.Sampler
        fault = Mock()
        fault.observe.side_effect = lambda: {
            "observed_at_ns": 100000000000 + support.age,
            "active_workers": 1,
            "worker_cpu_ns": support.age,
        }
        fault.stop.return_value = True
        phases = []
        fault.witness.side_effect = lambda phase: phases.append(phase)
        fault.receipt.side_effect = lambda: {
            "method": METHOD,
            "samples": [{"phase": p} for p in phases],
        }
        d.fault = fault
        return support, d, fault, phases

    def test_original_action_schedule_and_reservation_survive_fault_coexistence(self):
        support, d, fault, phases = self.driver_fixture()
        d.condition = "action"
        for age in range(3000000000, 17000000000, 50000000):
            if support.tick(age):
                break
        else:
            self.fail("fixed fault/action schedule did not finish")
        self.assertEqual(phases, ["baseline", "during", "restored"])
        self.assertEqual(d.completed_phases, phases)
        self.assertTrue(d.fault_closed)
        boundary = next(
            e for e in support.events if e["kind"] == "action_cost_boundary"
        )
        self.assertEqual(boundary["request"]["duration_ns"], 5000000000)
        result = next(e for e in support.events if e["kind"] == "action_cost_result")
        self.assertEqual(result["reserved_ns"], 7000000000)
        self.assertEqual(support.events[-1]["kind"], "n11_fault_cadence_result")
        fault.stop.assert_called_once()
        self.assertLessEqual(len(d.fault_rows), 192)

    def test_missing_or_dirty_fault_cleanup_cannot_finish_successfully(self):
        support, d, fault, _ = self.driver_fixture()
        fault.stop.return_value = False
        for age in range(3000000000, 17000000000, 50000000):
            try:
                support.tick(age)
            except ValueError as error:
                self.assertIn("cleanup", str(error))
                break
        else:
            self.fail("unverified cleanup accepted")
        self.assertFalse(d.fault_closed)
        self.assertFalse(
            any(e["kind"] == "n11_fault_cadence_result" for e in support.events)
        )

    def test_fault_sampling_failure_stops_instead_of_filling_a_healthy_zero(self):
        support, d, fault, _ = self.driver_fixture()
        fault.observe.side_effect = ValueError("ownership lost")
        with self.assertRaisesRegex(ValueError, "ownership lost"):
            support.tick(3000000000)
        self.assertEqual(d.fault_rows, [])

    def test_remote_pacing_cannot_follow_replaced_target(self):
        owner = SimpleNamespace(
            child=Mock(), generation=SimpleNamespace(owner="a", pipeline="b", peer="c")
        )
        slot = SimpleNamespace(owner=owner)
        service = SimpleNamespace(
            active={"first": slot},
            control=SimpleNamespace(directory="/tmp", device=1, inode=1),
        )
        remote = RemotePacing(service)
        service.active["first"] = SimpleNamespace(owner=owner)
        with self.assertRaisesRegex(ValueError, "replaced"):
            remote.observe()


@unittest.skipUnless(
    os.environ.get("N11_FAULT_BINDING_NATIVE_TESTS") == "1",
    "finite Linux worker fixture opt-in",
)
class NativeWorkerFixtureTests(unittest.TestCase):
    def test_finite_pacing_worker_retains_generation_bound_phase_and_cleanup_receipts(
        self,
    ):
        import tempfile
        import time
        from pathlib import Path

        from research.live_probe_control.capture.contained_capture import (
            GameCaptureContext,
        )
        from research.live_probe_control.control.contracts import Policy
        from research.live_probe_control.control.probe_transport import (
            EngineeringControl,
        )
        from research.live_probe_control.peers import peer_worker

        self.assertEqual(
            Path(peer_worker.__file__).resolve(),
            Path(__file__).resolve().parents[3]
            / "research/live_probe_control/peers/peer_worker.py",
        )
        from scripts.research.native_runtime.cost.game_thread_fault import write_marker
        from scripts.research.observations.native.stage_binding import read_trace
        from scripts.research.observations.native.fault_cadence_fixture import (
            child_main,
            intent,
            marker,
        )

        from qualification.test_fault_cadence_binding import (
            GENERATION,
            NativeFaultBindingTests,
        )

        with tempfile.TemporaryDirectory() as root:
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

            def initialize(media, bootstrap, emit):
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

            def main():
                media = peer_worker.PeerMedia(bootstrap, Mock())
                try:
                    media.pipeline.set_state(media.gst.State.PLAYING)
                    write_marker(
                        marker(root, vars(GENERATION), "start"),
                        intent(vars(GENERATION), "start"),
                    )
                    media.poll()
                    for phase, fps in (
                        ("baseline", 30),
                        ("during", 24),
                        ("restored", 30),
                    ):
                        media.pipeline.get_by_name("source_rate").set_property(
                            "caps",
                            media.gst.Caps.from_string(
                                f"video/x-raw,width=64,height=48,framerate={fps}/1"
                            ),
                        )
                        write_marker(
                            marker(root, vars(GENERATION), phase),
                            intent(vars(GENERATION), phase),
                        )
                        media.poll()
                        time.sleep(0.2)
                    self.assertTrue(media.close())
                    receipt = read_trace(root, vars(GENERATION))
                    self.assertEqual(receipt["method"], METHOD)
                    self.assertEqual(
                        [s["phase"] for s in receipt["samples"]],
                        ["baseline", "during", "restored"],
                    )
                    self.assertEqual(receipt["fault_restoration"], "verified")
                    self.assertTrue(receipt["worker_fault_applied"])
                    self.assertEqual(receipt["generation"], vars(GENERATION))
                    return 0
                finally:
                    media.close()

            env = {
                "N11_FAULT_CADENCE_FIXTURE": "stage_pacing",
                "N11_CADENCE_PRODUCER_REVISION": "a" * 40,
                "N10_BROWSER_ACCEPTANCE_MODE": "engineering-game-action-cost-v2",
            }
            with (
                patch.dict(os.environ, env),
                patch.object(sys, "argv", ["fixture", "--dedicated-peer-worker"]),
                patch.object(peer_worker.PeerMedia, "__init__", initialize),
                patch.object(peer_worker.PeerMedia, "poll", lambda media: None),
                patch.object(peer_worker.PeerMedia, "close", close),
                patch.object(peer_worker, "main", main),
            ):
                self.assertEqual(child_main(), 0)
