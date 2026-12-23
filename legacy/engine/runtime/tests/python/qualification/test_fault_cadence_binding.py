"""Owned faults remain separate from cadence restoration; no acquisition on import."""

import os
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import Mock

from research.live_probe_control.control.contracts import Generation
from research.scenario_harness import Budget, RuntimeLease, Timeline
from research.scenario_harness.contracts import SECOND, RunFailure
from scripts.research.observations.native.fault_cadence_binding import (
    PacingStageBinding,
    PressureFault,
    bind_pacing_stage,
    bind_pressure_fault,
)
from support.scenario_adapter_support import Clock, Processes

GENERATION = Generation("a" * 32, "b" * 32, "c" * 32)


class PressureFaultTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.lease = RuntimeLease(self.directory.name).__enter__()
        self.processes = Processes()
        self.clock = Clock()
        self.owns = Mock(return_value=True)
        self.fault = PressureFault(
            self.lease, "run-120309", GENERATION, self.owns, processes=self.processes
        )

    def tearDown(self):
        self.lease.__exit__()
        self.directory.cleanup()

    def budget(self):
        return Budget(Timeline(self.clock), self.clock.value + 5 * SECOND)

    def test_one_durable_child_active_across_cadence_and_restoration_then_reaped(self):
        self.fault.start(self.budget())
        samples = []
        for phase, cpu in (
            ("baseline", SECOND),
            ("during", 2 * SECOND),
            ("restored", 3 * SECOND),
        ):
            self.processes.live[101]["cpu"] = cpu
            samples.append(self.fault.witness(phase))
        self.assertEqual([s["active_workers"] for s in samples], [1, 1, 1])
        self.assertEqual(
            [s["worker_cpu_ns"] for s in samples], [SECOND, 2 * SECOND, 3 * SECOND]
        )
        self.assertTrue(self.fault.stop(self.budget()))
        self.assertEqual(self.lease.journal["state"], "clean")
        self.assertEqual(self.processes.reaped, [101])
        self.assertTrue(self.fault.stop(self.budget()))
        with self.assertRaises(ValueError):
            self.fault.start(self.budget())
        self.assertEqual(self.fault.receipt()["generation"], vars(GENERATION))

    def test_capture_loss_rejects_witness_but_still_cleans_exact_pressure_child(self):
        self.fault.start(self.budget())
        self.owns.return_value = False
        with self.assertRaises(ValueError):
            self.fault.witness("during")
        self.assertTrue(self.fault.stop(self.budget()))
        self.assertEqual(self.processes.reaped, [101])
        self.assertTrue(self.fault.receipt()["operation_failed"])

    def test_partial_start_keeps_exact_child_for_cleanup(self):
        self.processes.activation_check = Mock(
            side_effect=ValueError("activation failed")
        )
        with self.assertRaises(ValueError):
            self.fault.start(self.budget())
        self.assertEqual(self.lease.journal["state"], "active")
        self.assertTrue(self.fault.stop(self.budget()))
        self.assertEqual(self.processes.reaped, [101])

    def test_stuck_child_keeps_dirty_fault_lease_even_if_cadence_would_be_clean(self):
        self.fault.start(self.budget())
        self.processes.ignore_term = self.processes.ignore_kill = True
        self.assertFalse(self.fault.stop(self.budget()))
        self.assertEqual(self.lease.journal["state"], "dirty")
        self.assertEqual(self.fault.receipt()["fault_restoration"], "unverified")

    def test_foreign_or_reused_lease_is_never_admitted(self):
        self.owns.return_value = False
        with self.assertRaises(ValueError):
            self.fault.start(self.budget())
        self.assertIsNone(self.lease.journal)

    def test_phase_order_and_missing_baseline_are_not_filled(self):
        self.fault.start(self.budget())
        with self.assertRaises(ValueError):
            self.fault.witness("during")
        self.assertTrue(self.fault.stop(self.budget()))
        self.assertEqual(self.fault.receipt()["samples"], [])

    def test_child_cpu_reset_or_identity_change_rejects_fresh_witness(self):
        self.fault.start(self.budget())
        self.processes.live[101]["cpu"] = SECOND
        self.fault.witness("baseline")
        self.processes.live[101]["cpu"] = 1
        with self.assertRaises(RunFailure):
            self.fault.witness("during")
        self.assertTrue(self.fault.stop(self.budget()))
        self.assertTrue(self.fault.receipt()["operation_failed"])

    def test_cancelled_start_is_still_cleanable_with_fresh_cleanup_budget(self):
        cancelled = Budget(
            Timeline(self.clock), self.clock.value + SECOND, cancelled=lambda: True
        )
        with self.assertRaises(RunFailure):
            self.fault.start(cancelled)
        self.assertTrue(self.fault.stop(self.budget()))
        self.assertEqual(self.lease.journal["state"], "clean")

    def test_reused_fault_lease_requires_explicit_recovery_even_when_prior_clean(self):
        self.fault.start(self.budget())
        self.assertTrue(self.fault.stop(self.budget()))
        with self.assertRaises(ValueError):
            PressureFault(
                self.lease,
                "run-120311",
                GENERATION,
                self.owns,
                processes=self.processes,
            )

    def test_host_binding_rejects_peer_replacement_and_shared_cadence_directory(self):
        from research.live_probe_control.control.probe_transport import (
            EngineeringControl,
        )

        control = Mock(spec=EngineeringControl)
        control.matches_source.return_value = True
        control.device, control.inode = -1, -1
        slots = {
            peer: SimpleNamespace(
                failure=None, owner=SimpleNamespace(generation=GENERATION, child=Mock())
            )
            for peer in ("first", "second")
        }
        for slot in slots.values():
            slot.owner.child.poll.return_value = None
        service = SimpleNamespace(control=control, source="isolated_game", active=slots)
        fault = bind_pressure_fault(
            service, self.lease, "run-120312", processes=self.processes
        )
        control.check_capture.assert_called_once()
        service.active = dict(slots, second=SimpleNamespace())
        with self.assertRaises(ValueError):
            fault.start(self.budget())
        service.active = slots
        saved_child = slots["first"].owner.child
        slots["first"].owner.child = Mock()
        slots["first"].owner.child.poll.return_value = None
        with self.assertRaises(ValueError):
            fault.start(self.budget())
        slots["first"].owner.child = saved_child
        info = os.fstat(self.lease.directory_fd)
        control.device, control.inode = info.st_dev, info.st_ino
        with self.assertRaisesRegex(ValueError, "separate"):
            bind_pressure_fault(
                service, self.lease, "run-120312", processes=self.processes
            )


class PacingFaultTests(unittest.TestCase):
    def test_binding_refuses_a_live_offer_or_foreign_bootstrap_before_mutation(self):
        for offer, bootstrap in ((object(), {}), (None, {"foreign": True})):
            media = SimpleNamespace(closed=False, offer=offer, bootstrap={})
            with self.assertRaisesRegex(ValueError, "pre-offer"):
                bind_pacing_stage(media, bootstrap)

    def test_rejected_pacing_witness_cannot_be_replaced_by_later_valid_calls(self):
        binding = object.__new__(PacingStageBinding)
        binding.samples = []
        binding.fault_failed = False
        binding.closed = False
        with self.assertRaises(ValueError):
            binding.witness("during")
        self.assertTrue(binding.fault_failed)
        with self.assertRaises(ValueError):
            binding.witness("baseline")
        self.assertEqual(binding.samples, [])

    def test_unverified_pacing_cleanup_cannot_turn_into_verified_restoration(self):
        binding = object.__new__(PacingStageBinding)
        binding.closed = False
        binding.fault_restored = False
        binding.fault_failed = False
        binding.pacer = Mock(failed=True, expired=False)
        binding.pacer.stop.return_value = False
        binding.binding = Mock()
        binding.recording = Mock()
        binding.samples = []
        binding.close()
        self.assertTrue(
            binding.closed, "trace is frozen even if fault restoration failed"
        )
        self.assertFalse(binding.fault_restored)
        binding.recording.finish.assert_called_once()
        media = SimpleNamespace(bootstrap={"generation": vars(GENERATION)}, origin=1)
        from unittest.mock import patch

        with patch(
            "scripts.research.observations.native.cadence_compatibility.namespace",
            return_value={},
        ):
            binding.recording.streams = []
            receipt = binding.receipt(media, "a" * 40)
        self.assertEqual(receipt["fault_restoration"], "unverified")
        self.assertNotEqual(receipt["method"], "n11-cadence-stage-compatibility-v1")


@unittest.skipUnless(
    os.environ.get("N11_FAULT_BINDING_NATIVE_TESTS") == "1", "Linux finite Gst opt-in"
)
class NativeFaultBindingTests(unittest.TestCase):
    @staticmethod
    def pipeline():
        import gi

        gi.require_version("Gst", "1.0")
        from gi.repository import Gst

        Gst.init(None)
        pipeline = Gst.parse_launch(
            'videotestsrc name=video_capture is-live=true ! capsfilter name=source_rate caps="video/x-raw,width=64,height=48,framerate=30/1" ! videoconvert ! video/x-raw,format=I420 ! identity name=captured ! queue name=pre_encoder_queue max-size-buffers=1 leaky=downstream ! vp8enc name=video_encoder deadline=1 ! identity name=encoded ! fakesink sync=false'
        )
        return Gst, pipeline

    def test_pacing_stays_active_across_real_caps_changes_and_restores_before_teardown(
        self,
    ):
        import time

        Gst, pipeline = self.pipeline()
        binding = PacingStageBinding(pipeline, Gst, lambda: True)
        try:
            pipeline.set_state(Gst.State.PLAYING)
            binding.start_fault()
            for fps, phase in ((30, "baseline"), (24, "during"), (30, "restored")):
                pipeline.get_by_name("source_rate").set_property(
                    "caps",
                    Gst.Caps.from_string(
                        f"video/x-raw,width=64,height=48,framerate={fps}/1"
                    ),
                )
                time.sleep(0.7)
                self.assertEqual(binding.witness(phase)["sleep_time_us"], 50000)
                self.assertGreater(
                    pipeline.get_by_name("encoded")
                    .get_property("stats")
                    .get_value("num-buffers"),
                    0,
                )
            binding.close()
            self.assertEqual(binding.element.get_property("sleep-time"), 0)
            self.assertTrue(binding.fault_restored)
            self.assertTrue(binding.closed)
            self.assertTrue(
                binding.recording.snapshot("a" * 40, "synthetic")["streams"]
            )
        finally:
            binding.close()
            pipeline.set_state(Gst.State.NULL)

    def test_real_single_pressure_child_is_stopped_early_with_clean_lease(self):
        import time

        from research.scenario_harness.pressure import LinuxProcesses

        with tempfile.TemporaryDirectory() as root, RuntimeLease(root) as lease:
            fault = PressureFault(
                lease,
                "run-120310",
                GENERATION,
                lambda: True,
                processes=LinuxProcesses(),
            )

            def budget():
                return Budget(
                    Timeline(time.monotonic_ns), time.monotonic_ns() + 3 * SECOND
                )

            try:
                fault.start(budget())
                time.sleep(0.05)
                first = fault.witness("baseline")
                time.sleep(0.05)
                second = fault.witness("during")
                self.assertGreater(second["worker_cpu_ns"], first["worker_cpu_ns"])
            finally:
                self.assertTrue(fault.stop(budget()))
            self.assertEqual(lease.journal["state"], "clean")
            self.assertTrue(
                all(
                    child.poll() is not None
                    for child in fault.manager.children.values()
                )
            )
            self.assertEqual(fault.manager.handles, {})

    def test_live_pipeline_is_never_relinked(self):
        Gst, pipeline = self.pipeline()
        try:
            pipeline.set_state(Gst.State.PLAYING)
            pipeline.get_state(Gst.SECOND)
            with self.assertRaisesRegex(ValueError, "pre-offer idle"):
                PacingStageBinding(pipeline, Gst, lambda: True)
            self.assertIsNone(pipeline.get_by_name("n11_cadence_fault_pacer"))
        finally:
            pipeline.set_state(Gst.State.NULL)

    def test_foreign_pacing_is_not_overwritten_or_reported_restored(self):
        Gst, pipeline = self.pipeline()
        binding = PacingStageBinding(pipeline, Gst, lambda: True)
        try:
            binding.start_fault()
            binding.element.set_property("sleep-time", 51000)
            with self.assertRaises(ValueError):
                binding.witness("baseline")
            binding.close()
            self.assertFalse(binding.fault_restored)
            self.assertTrue(binding.pacer.failed)
            self.assertEqual(binding.element.get_property("sleep-time"), 51000)
        finally:
            binding.close()
            pipeline.set_state(Gst.State.NULL)
