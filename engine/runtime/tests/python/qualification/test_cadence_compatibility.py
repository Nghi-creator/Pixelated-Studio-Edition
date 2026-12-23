"""Fixture-only admission and trace custody; no acquisition on import."""
import tempfile
import os
import time
import sys
from unittest.mock import patch
from unittest.mock import Mock
from types import SimpleNamespace
import unittest
from pathlib import Path

from scripts.research.observations.native.cadence_compatibility import (
    compatibility_enabled, trace_name, publish_trace, read_trace,
    StageBinding,
    peer_subprocess_proxy,
)


class CompatibilityTests(unittest.TestCase):
    def test_host_check_rejects_child_but_binding_validates_existing_parent_owned_pins(self):
        from research.live_probe_control.capture.contained_capture import GameCaptureContext
        from research.live_probe_control.control.contracts import Policy
        from research.live_probe_control.control.probe_transport import EngineeringControl
        from scripts.research.observations.native.cadence_compatibility import bind_stage
        with tempfile.TemporaryDirectory() as root:
            info=Path(root).stat()
            context=GameCaptureContext(10,100,11,110,12,120,1,99)
            config=EngineeringControl(root,Policy(24,60,5_000_000_000,3,12_000_000_000,1_000_000_000,20,100_000_000),info.st_dev,info.st_ino,context)
            with patch("os.getpid",return_value=20):
                with self.assertRaisesRegex(ValueError,"capture owner does not match"):
                    config.check_capture()
            lease=SimpleNamespace(context=context,healthy=Mock(return_value=True))
            media=SimpleNamespace(capture_lease=lease,pipeline=object(),gst=object())
            bootstrap=dict(body=dict(source="isolated_game",control=config.wire()))
            factory=Mock()
            with patch("os.getppid",return_value=10),patch.object(EngineeringControl,"check_capture",side_effect=AssertionError("host-only check")):
                bind_stage(media,bootstrap,factory=factory)
            lease.healthy.assert_called_once_with(force=True)
            factory.assert_called_once_with(media.pipeline,media.gst)
            lease.healthy.return_value=False
            with patch("os.getppid",return_value=10):
                with self.assertRaises(ValueError): bind_stage(media,bootstrap,factory=factory)
    def test_fixture_launcher_passes_only_its_three_explicit_values_after_environment_filtering(self):
        env = dict(N11_CADENCE_COMPATIBILITY="1", N11_CADENCE_PRODUCER_REVISION="a"*40,
                   N10_BROWSER_ACCEPTANCE_MODE="engineering-game-action-cost-v2")
        with patch.dict(os.environ, env), patch("subprocess.Popen") as launch:
            proxy=peer_subprocess_proxy()
            supplied={"PYTHONPATH":"."}
            proxy.Popen([sys.executable,"-u","-m","research.live_probe_control.peers.peer_worker","--dedicated-peer-worker"],env=supplied)
            self.assertEqual(launch.call_args.kwargs["env"],dict(supplied,**env))
            self.assertEqual(supplied,{"PYTHONPATH":"."})
            with self.assertRaises(ValueError): proxy.Popen(["other"],env=supplied)
            self.assertEqual(launch.call_count,1)
    def test_explicit_closed_mode_and_revision(self):
        self.assertFalse(compatibility_enabled({}, "production-admission"))
        env = {"N11_CADENCE_COMPATIBILITY": "1", "N11_CADENCE_PRODUCER_REVISION": "a" * 40}
        self.assertTrue(compatibility_enabled(env, "engineering-game-action-cost-v2"))
        for mode in ("production-admission", "engineering-game-action-cost", "engineering-n11-pacing-paired"):
            with self.assertRaises(ValueError): compatibility_enabled(env, mode)
        with self.assertRaises(ValueError): compatibility_enabled({**env, "N11_CADENCE_PRODUCER_REVISION": "unknown"}, "engineering-game-action-cost-v2")

    def test_trace_file_is_exclusive_and_bound_to_generation(self):
        with tempfile.TemporaryDirectory() as root:
            generation = dict(owner="owner", pipeline="pipeline", peer="peer")
            value = dict(generation=generation, closed=True)
            publish_trace(root, generation, value)
            self.assertEqual(read_trace(root, generation), value)
            with self.assertRaises(FileExistsError): publish_trace(root, generation, value)
            with self.assertRaises(ValueError): trace_name(dict(generation, pipeline="../outside"))
            path = Path(root) / trace_name(generation)
            path.unlink(); path.symlink_to("/dev/null")
            with self.assertRaises((OSError, ValueError)): read_trace(root, generation)
            with self.assertRaises(ValueError): publish_trace(root, generation, value, directory_identity=(0,0))

    @unittest.skipUnless(os.environ.get("N11_CADENCE_BINDING_NATIVE_TESTS") == "1", "Linux Gst opt-in")
    def test_native_trace_survives_real_caps_changes_without_cross_epoch_pairs(self):
        import gi
        gi.require_version("Gst", "1.0")
        from gi.repository import Gst
        Gst.init(None)
        pipeline = Gst.parse_launch(
            'videotestsrc name=video_capture is-live=true ! capsfilter name=source_rate caps="video/x-raw,width=64,height=48,framerate=30/1" '
            '! videoconvert ! video/x-raw,format=I420 ! identity name=captured '
            '! queue name=pre_encoder_queue max-size-buffers=1 leaky=downstream '
            '! vp8enc name=video_encoder deadline=1 ! identity name=encoded ! fakesink sync=false')
        binding = StageBinding(pipeline, Gst)
        try:
            pipeline.set_state(Gst.State.PLAYING)
            for fps in (30, 24, 30):
                pipeline.get_by_name("source_rate").set_property("caps", Gst.Caps.from_string(f"video/x-raw,width=64,height=48,framerate={fps}/1"))
                time.sleep(2)
                caps = pipeline.get_by_name("video_capture").get_static_pad("src").get_current_caps()
                from contextlib import nullcontext
                structure = caps.get_structure(0)
                with structure if hasattr(structure, "__enter__") else nullcontext(structure) as fields:
                    self.assertEqual(fields.get_fraction("framerate")[1:], (fps, 1))
            binding.close()
            trace = binding.recording.snapshot("a" * 40, "synthetic")
            pairs = 0
            for stream in trace["streams"]:
                frames = {f["frame_id"]: f for f in stream["frames"]}
                by_frame = {}
                for event in stream["events"]:
                    by_frame.setdefault(event["frame_id"], {})[event["boundary"]] = event["timestamp_ns"]
                for frame, events in by_frame.items():
                    if all(k in events for k in ("capture_output", "pre_encode_queue_enter")):
                        self.assertEqual(frames[frame]["correlation"], "exact")
                        self.assertGreaterEqual(events["pre_encode_queue_enter"], events["capture_output"])
                        pairs += 1
                self.assertEqual(stream["loss"]["frame_capacity_dropped"], 0)
                self.assertEqual(stream["loss"]["event_capacity_dropped"], 0)
            self.assertGreaterEqual(pairs, 120)
            self.assertFalse(binding.binding.probes)
            if os.environ.get("N11_CADENCE_BINDING_TEST_TRACE_EXPORT") == "1":
                import json
                print("N11_BINDING_TEST_TRACE " + json.dumps(trace, separators=(",", ":")))
        finally:
            binding.close()
            pipeline.set_state(Gst.State.NULL)
