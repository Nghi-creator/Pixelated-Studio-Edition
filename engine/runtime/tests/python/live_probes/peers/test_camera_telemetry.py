"""Passive encoder telemetry from dedicated and in-process peers."""

import sys
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[4]))
from camera_bridge.camera_config import parse_stream_profile
from camera_bridge.camera_state import write_encoder_telemetry


class TelemetryTests(unittest.TestCase):
    def payload(self, peers):
        with patch("camera_bridge.camera_state.atomic_write_json") as write:
            write_encoder_telemetry("unused", "session", peers)
            return write.call_args.args[1]

    def peer(self, **changes):
        fields = {
            "state": "playing",
            "capture_buffers": 30,
            "encoded_buffers": 29,
            "queue_overruns_total": 1,
            "pre_encoder_queue_level": 0,
            "post_encoder_queue_level": 1,
            "cpu_used": 6,
            "max_quantizer": 48,
            "target_bitrate": 1500000,
            "configured_fps": 30,
        }
        fields.update(changes)
        return {
            "worker_token": "token",
            "worker_snapshot": fields,
            "worker_snapshot_received_ns": time.monotonic_ns(),
        }

    def test_missing_and_stale_worker_metrics_do_not_become_zero(self):
        for peer in (
            {"worker_token": "token"},
            self.peer(capture_buffers=None),
            self.peer(capture_buffers=True),
        ):
            payload = self.payload({"peer": peer})
            self.assertIsNone(payload["framesInTotal"])
        peer = self.peer()
        peer["worker_snapshot_received_ns"] -= 3000000000
        payload = self.payload({"peer": peer})
        self.assertIsNone(payload["framesInTotal"])
        self.assertIsNone(payload["queueLevelBuffers"])
        self.assertIsNone(payload["targetFps"])

    def test_metrics_use_native_values_not_declared_profile(self):
        payload = self.payload({"peer": self.peer(configured_fps=24)})
        self.assertEqual(payload["targetFps"], 24)
        self.assertEqual(payload["targetBitrateKbps"], 1500)
        self.assertEqual(payload["framesOutTotal"], 29)
        self.assertEqual(payload["queueLevelBuffers"], 1)
        self.assertNotIn("read_end_ns", payload)

    def test_partial_aggregate_and_mixed_settings_are_unknown(self):
        payload = self.payload(
            {
                "one": self.peer(),
                "two": self.peer(configured_fps=24, pre_encoder_queue_level=None),
            }
        )
        self.assertEqual(payload["framesInTotal"], 60)
        self.assertIsNone(payload["targetFps"])
        self.assertIsNone(payload["queueLevelBuffers"])

    def test_in_process_queue_getter_failure_is_unknown(self):
        peer = {
            "frames_in_total": 4,
            "frames_out_total": 3,
            "frames_dropped_total": 0,
            "stream_profile": parse_stream_profile('{"id":"balanced","fps":30,"bitrateKbps":1500}'),
            "pre_encoder_queue": None,
            "post_encoder_queue": None,
        }
        self.assertIsNone(self.payload({"peer": peer})["queueLevelBuffers"])
        self.assertEqual(self.payload({})["queueLevelBuffers"], 0)


if __name__ == "__main__":
    unittest.main()
