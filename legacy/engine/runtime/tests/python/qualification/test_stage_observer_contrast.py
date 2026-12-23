"""OFF changes only the stage recorder; both arms retain the same state cycle."""
import unittest
import os
from types import SimpleNamespace
from unittest.mock import Mock, patch, call

from scripts.research.observations.native.stage_observer_protocol import contrast_arm
from scripts.research.observations.native.cadence_compatibility import StageBinding, DisabledStageBinding


class ObserverContrastTests(unittest.TestCase):
    @unittest.skipUnless(os.environ.get("N11_CADENCE_BINDING_NATIVE_TESTS")=="1","Linux Gst opt-in")
    def test_native_both_arms_drain_same_finite_pipeline_with_only_on_stage_data(self):
        import gi
        gi.require_version("Gst","1.0")
        from gi.repository import Gst
        Gst.init(None)
        for cls in (DisabledStageBinding,StageBinding):
            pipeline=Gst.parse_launch('videotestsrc name=video_capture is-live=true num-buffers=60 ! video/x-raw,width=64,height=48,framerate=30/1 '
              '! videoconvert ! video/x-raw,format=I420 ! identity name=captured ! queue name=pre_encoder_queue '
              '! vp8enc name=video_encoder deadline=1 ! identity name=encoded ! fakesink sync=false')
            binding=cls(pipeline,Gst)
            try:
                pipeline.set_state(Gst.State.PLAYING)
                end=pipeline.get_bus().timed_pop_filtered(6*Gst.SECOND,Gst.MessageType.EOS|Gst.MessageType.ERROR)
                self.assertIsNotNone(end);self.assertEqual(end.type,Gst.MessageType.EOS)
                self.assertEqual(pipeline.get_by_name("captured").get_property("stats").get_value("num-buffers"),60)
                binding.close()
                if cls is StageBinding:
                    trace=binding.recording.snapshot("a"*40,"synthetic")
                    self.assertEqual(sum(len(s["frames"]) for s in trace["streams"]),60)
                    self.assertFalse(binding.binding.probes)
                else:
                    self.assertFalse(hasattr(binding,"recording"));self.assertEqual(binding.installed_stage_probes,0)
            finally:
                binding.close();pipeline.set_state(Gst.State.NULL)
    def test_closed_opt_in_cannot_disable_receiver_observations_or_mix_old_protocol(self):
        self.assertIsNone(contrast_arm({},"production-admission"))
        env=dict(N11_STAGE_OBSERVER_CONTRAST="off",N11_CADENCE_PRODUCER_REVISION="a"*40)
        self.assertEqual(contrast_arm(env,"engineering-game-unchanged-cost-v2"),"off")
        for mode in ("observer-moving-off","production-admission","engineering-game-action-cost-v2"):
            with self.assertRaises(ValueError):contrast_arm(env,mode)
        with self.assertRaises(ValueError):contrast_arm(dict(env,N11_CADENCE_COMPATIBILITY="1"),"engineering-game-unchanged-cost-v2")

    def test_off_allocates_no_collector_and_has_identical_state_preparation(self):
        gst=SimpleNamespace(State=SimpleNamespace(NULL="NULL",READY="READY",VOID_PENDING="VOID"),StateChangeReturn=SimpleNamespace(FAILURE="FAILURE"),SECOND=1)
        off, on=Mock(),Mock()
        for pipeline in (off,on):
            pipeline.set_state.return_value="SUCCESS";pipeline.get_state.return_value=("SUCCESS","NULL","VOID")
        module="scripts.research.observations.native.cadence_compatibility"
        with patch(module+".HostTraceRecording",side_effect=AssertionError("OFF collector")),patch(module+".install_host_trace",side_effect=AssertionError("OFF probes")):
            disabled=DisabledStageBinding(off,gst)
            disabled.close()
        self.assertEqual(disabled.installed_stage_probes,0)
        self.assertFalse(hasattr(disabled,"recording"))
        with patch(module+".HostTraceRecording"),patch(module+".install_host_trace",return_value=SimpleNamespace(probes=[1,2,3,4,5],close=Mock())):
            enabled=StageBinding(on,gst);enabled.close()
        self.assertEqual(enabled.installed_stage_probes,5)
        self.assertEqual(off.set_state.call_args_list,on.set_state.call_args_list)
        self.assertEqual(off.set_state.call_args_list,[call("NULL"),call("READY")])
