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
        with self.assertRaises(ValueError):
            adapter_preflights(SimpleNamespace(peers={}))
