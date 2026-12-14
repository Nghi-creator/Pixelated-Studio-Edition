"""Deterministic recipe and proof that setup preflight never prepares or activates a fault."""

import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
from research.scenario_harness.fixture.scene import COUNT, HEIGHT, SIZE, WIDTH, positions, shapes
from research.scenario_harness.fixture.preflight import adapter_preflights, main, private_environment


class SceneTests(unittest.TestCase):
    def test_exact_seeded_recipe_moves_and_stays_inside_fixed_capture(self):
        self.assertEqual(len(shapes()), COUNT)
        self.assertEqual(shapes(), shapes())
        self.assertNotEqual(positions(0), positions(1))
        for frame in [0, 1, 900, 1800]:
            self.assertEqual(len(positions(frame)), 512)
            for x, y, color in positions(frame):
                self.assertTrue(0 <= x < WIDTH - SIZE and 0 <= y < HEIGHT - SIZE)
                self.assertTrue(0 <= color < 0x1000000)
        for invalid in [True, -1, 1801, 0.5]:
            with self.assertRaises(ValueError):
                positions(invalid)


class PreflightTests(unittest.TestCase):
    def test_cpu_context_unavailable_or_changed_cannot_match(self):
        from research.scenario_harness.fixture.readiness import same_cpu_budget, cpu_budget_snapshot
        observed = dict(state="observed", cpu_allocation=1, affinity_cpu_count=8,
                        limits=[dict(ancestor_depth=0, quota_us=100000, period_us=100000)])
        self.assertTrue(same_cpu_budget(observed, dict(observed)))
        self.assertFalse(same_cpu_budget(observed, dict(observed, limits=[dict(
            ancestor_depth=0, quota_us=1000000, period_us=1000000)])))
        self.assertFalse(same_cpu_budget({}, {}))
        with patch("research.scenario_harness.camera_runtime.cpu_budget_context", side_effect=OSError("private-path")):
            unavailable = cpu_budget_snapshot()
        self.assertEqual(unavailable, dict(state="unavailable", reason="cpu_budget_unavailable"))
        self.assertFalse(same_cpu_budget(unavailable, unavailable))

    def test_native_receiver_offer_keeps_audio_with_normal_camera_bundle_default(self):
        import os
        if os.environ.get("N5_NATIVE_FIXTURE_TESTS") != "1":
            self.skipTest("explicit native SDP fixture check required")
        import gi
        gi.require_version("Gst", "1.0")
        gi.require_version("GstWebRTC", "1.0")
        from gi.repository import Gst, GstWebRTC
        from research.scenario_harness.fixture.receiver import (
            RECEIVE_CODECS, RECEIVER_BUNDLE_POLICY, copy_offer)
        Gst.init(None)
        pipelines = []
        peers = []
        def action(peer, name, *args):
            promise = Gst.Promise.new()
            peer.emit(name, *args, promise)
            self.assertEqual(promise.wait(), Gst.PromiseResult.REPLIED)
            reply = promise.get_reply()
            if reply is not None and reply.has_field("error"):
                self.assertIsNone(reply.get_value("error"))
            return promise
        try:
            for receiver in [True, False]:
                pipeline = Gst.Pipeline.new(None)
                pipelines.append(pipeline)
                peer = Gst.ElementFactory.make("webrtcbin")
                pipeline.add(peer)
                if receiver:
                    peer.set_property("bundle-policy", RECEIVER_BUNDLE_POLICY)
                else:
                    self.assertEqual(peer.get_property("bundle-policy").value_nick, "none")
                for media, codec, payload, rate in RECEIVE_CODECS:
                    extra = ",encoding-params=(string)2" if media == "audio" and not receiver else ""
                    caps = Gst.Caps.from_string(f"application/x-rtp,media={media},encoding-name={codec},payload={payload},clock-rate={rate}{extra}")
                    direction = (GstWebRTC.WebRTCRTPTransceiverDirection.RECVONLY if receiver
                                 else GstWebRTC.WebRTCRTPTransceiverDirection.SENDONLY)
                    peer.emit("add-transceiver", direction, caps)
                pipeline.set_state(Gst.State.PLAYING)
                peers.append(peer)
            promise = action(peers[0], "create-offer", None)
            offer = copy_offer(promise)
            action(peers[0], "set-local-description", offer)
            action(peers[1], "set-remote-description", offer)
            promise = action(peers[1], "create-answer", None)
            reply = promise.get_reply()
            answer = reply.get_value("answer").copy()
            # SDP text avoids unsafe borrowed GstSDPMedia wrapper access.
            sections = [line.split() for line in answer.sdp.as_text().splitlines()
                        if line.startswith("m=")]
            self.assertEqual([s[0] for s in sections], ["m=video", "m=audio"])
            self.assertTrue(all(section[1] != "0" for section in sections),
                            "both negotiated media sections must stay enabled")
        finally:
            for pipeline in pipelines:
                pipeline.set_state(Gst.State.NULL)

    def test_receive_payloads_match_the_normal_camera_fixed_rtp_contract(self):
        import re
        from research.scenario_harness.fixture.receiver import RECEIVE_CODECS
        camera = (Path(__file__).resolve().parents[3] / "camera.py").read_text()
        for media, codec, payload, _rate in RECEIVE_CODECS:
            matches = re.findall(
                rf"application/x-rtp,media={media},encoding-name={codec},payload=(\d+)", camera)
            self.assertEqual(matches, [str(payload)], (media, codec))
        self.assertEqual(len(RECEIVE_CODECS), 2)

    def test_native_receiver_caps_match_only_fixed_supported_rtp_media(self):
        from research.scenario_harness.fixture.receiver import receiver_media
        try:
            import gi
            gi.require_version("Gst", "1.0")
        except (ImportError, ValueError):
            self.skipTest("GStreamer introspection unavailable")
        from gi.repository import Gst
        Gst.init(None)
        for text, expected in [
            ("application/x-rtp,media=video,encoding-name=VP8,payload=96,clock-rate=90000", "video"),
            ("application/x-rtp,media=audio,encoding-name=OPUS,payload=97,clock-rate=48000", "audio"),
            ("application/x-rtp,media=video,encoding-name=H264", None),
            ("application/x-rtp,media=audio,encoding-name=VP8", None),
            ("application/x-rtp,media=video", None),
            ("video/x-raw,format=I420", None),
            ("application/x-rtp,media={video,audio},encoding-name=VP8", None),
            ("ANY", None), ("EMPTY", None),
        ]:
            with self.subTest(caps=text):
                self.assertEqual(receiver_media(Gst.Caps.from_string(text), Gst), expected)
        self.assertIsNone(receiver_media(None, Gst))

    def test_offer_copy_keeps_native_reply_alive_until_copy_finishes(self):
        from research.scenario_harness.fixture.receiver import copy_offer
        alive = set()
        class BorrowedOffer:
            def copy(self):
                if not alive:
                    raise ValueError("native reply storage released")
                return "owned-offer"
        class Reply:
            def __init__(self):
                alive.add("reply")
            def __del__(self):
                alive.clear()
            def get_value(self, key):
                if key != "offer":
                    raise ValueError("unexpected field")
                return BorrowedOffer()
        promise = SimpleNamespace(get_reply=Reply)
        self.assertEqual(copy_offer(promise), "owned-offer")
        self.assertFalse(alive)

    def test_snapshot_isolates_decode_stall_without_exposing_private_payload(self):
        from research.scenario_harness.fixture.preflight import readiness_snapshot
        class Transport:
            def get_property(self, key):
                return SimpleNamespace(value_nick="connected")
        camera = SimpleNamespace(peers={"private-peer-id": dict(
            webrtcbin=Transport(), frames_out_total=42,
            pipeline=SimpleNamespace(get_state=lambda _: (None, SimpleNamespace(value_nick="playing"), None)),
        )})
        progress = dict(video_frames=0, received=9.9, receiver_status={
            "connection_state": "connected", "answer_received": True, "sdp": "private-payload",
        })
        snapshot = readiness_snapshot(camera, progress, [], 10)
        self.assertEqual(snapshot["failed_checks"], ["decoded_receiver_progress"])
        self.assertEqual(snapshot["encoder_frames"], 42)
        self.assertNotIn("sdp", snapshot["receiver"])
        self.assertNotIn("private-peer-id", str(snapshot))
        self.assertNotIn("private-payload", str(snapshot))

    def test_snapshot_handles_missing_peer_and_stale_receiver_without_claiming_ready(self):
        from research.scenario_harness.fixture.preflight import readiness_snapshot
        result = readiness_snapshot(SimpleNamespace(), dict(video_frames=0, received=0), [], 10)
        self.assertIn("one_camera_peer", result["failed_checks"])
        self.assertIn("fresh_receiver_report", result["failed_checks"])
        self.assertIsNone(result["receiver_report_age_ms"])

    def test_audio_server_is_explicit_and_cannot_autoload_a_conflicting_sink(self):
        from research.scenario_harness.fixture import preflight
        with tempfile.TemporaryDirectory() as directory:
            preflight.private_environment(directory)
            args, environment = preflight.private_audio(directory)
            self.assertIn("-n", args)
            socket = Path(directory) / "pulse/native"
            self.assertEqual(environment["PULSE_SERVER"], "unix:" + str(socket))
            self.assertIn(f"--load=module-native-protocol-unix socket={socket} auth-anonymous=0", args)
            self.assertEqual(args.count("--load=module-null-sink sink_name=auto_null"), 1)

    def test_monitor_readiness_rejects_the_observed_renamed_source(self):
        from research.scenario_harness.fixture import preflight
        for source, expected in [("auto_null.2.monitor", False), ("auto_null.monitor", True)]:
            with patch.object(preflight.subprocess, "run", return_value=SimpleNamespace(
                returncode=0, stdout=f"1\t{source}\tmodule-null-sink.c\ts16le 2ch 44100Hz\tIDLE\n"
            )):
                self.assertEqual(preflight.monitor_ready({"PULSE_SERVER": "unix:/private/native"}), expected)

    def test_audio_configuration_is_private_without_writing_the_user_home(self):
        with tempfile.TemporaryDirectory() as directory:
            environment = private_environment(Path(directory))
            self.assertNotIn("HOME", environment)
            self.assertEqual(environment["XDG_RUNTIME_DIR"], directory)
            for name in ["XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"]:
                path = Path(environment[name])
                self.assertTrue(path.is_relative_to(directory))
                self.assertEqual(path.stat().st_mode & 0o777, 0o700)

    def test_import_or_wrong_invocation_cannot_start_the_fixture(self):
        with patch.object(sys, "argv", ["fixture", "--run-campaign"]):
            with self.assertRaisesRegex(ValueError, "preflight-only"):
                main()

    def test_only_read_only_preflight_of_exact_three_adapters_is_called(self):
        observed = []
        class Runtime:
            def __init__(self, camera, peer, lease, workload):
                self.resources = None
                self.pacer = SimpleNamespace(started=False)
                self.prepare = lambda *_: self.fail("must never prepare")
            def preflight(self, plan, budget):
                observed.append((plan.scenario, plan.workers, plan.durations_ns))
                return SimpleNamespace(state="available", reason=None, runtime=())
        camera = SimpleNamespace(peers={"owned": object()}, N5_WORKLOAD_DECLARATION=object())
        with patch("research.scenario_harness.camera_runtime.LinuxCameraRuntime", Runtime), patch("research.scenario_harness.pacing_runtime.PacingCameraRuntime", Runtime):
            rows = adapter_preflights(camera)
        self.assertEqual([x[1] for x in observed], [0, 2, 0])
        self.assertEqual([r["scenario"] for r in rows], ["healthy", "host_contention", "render_capture_slowdown"])
        self.assertTrue(all(x[2] == tuple(t * 10**9 for t in (10,30,30,30,30,10)) for x in observed))
        observed.clear()
        with patch("research.scenario_harness.camera_runtime.LinuxCameraRuntime", Runtime), patch("research.scenario_harness.pacing_runtime.PacingCameraRuntime", Runtime):
            adapter_preflights(camera, pressure_workers=1)
        self.assertEqual([x[1] for x in observed], [0, 1, 0])
        with self.assertRaises(ValueError):
            adapter_preflights(SimpleNamespace(peers={}))
