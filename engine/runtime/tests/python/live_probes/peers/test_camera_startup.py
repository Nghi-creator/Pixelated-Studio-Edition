"""Boot camera.py with no network, media or child processes."""

import os
import runpy
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

RUNTIME = Path(__file__).resolve().parents[4]
WORKERS = "PIXELATED_DEDICATED_PEER_WORKERS"
RECEIVERS = "PIXELATED_RECEIVER_OBSERVATIONS"


class CameraStartupTests(unittest.TestCase):
    def boot(self, flags):
        socket = MagicMock()
        socket.Client.return_value.event.side_effect = lambda fn: fn
        socket.Client.return_value.on.side_effect = lambda _: lambda fn: fn
        media = MagicMock()
        modules = {"gi": MagicMock(), "gi.repository": media, "socketio": socket}
        with patch.dict(os.environ, flags, clear=True), patch.dict(sys.modules, modules), \
                patch.object(sys, "argv", ["camera.py"]), patch.object(sys, "path", [str(RUNTIME), *sys.path]):
            for name in tuple(sys.modules):
                if name.startswith("research.live_probe_control"):
                    del sys.modules[name]
            camera = runpy.run_path(str(RUNTIME / "camera.py"))
            imports = {name for name in sys.modules if name.startswith("research.live_probe_control")}
        socket.Client.return_value.connect.assert_called_once()
        media.GLib.timeout_add_seconds.assert_called_once_with(1, camera["publish_encoder_telemetry"])
        return camera, imports

    def test_default_boot_records_telemetry_without_control_imports(self):
        camera, imports = self.boot({})
        self.assertIsNone(camera["WORKERS"])
        self.assertIsNone(camera["RECEIVERS"])
        camera["on_receiver_bound"]({})
        camera["on_receiver_observation"]({})
        self.assertFalse(imports, imports)

    def test_workers_and_receiver_are_separate_opt_ins(self):
        for flag in ("0", "1"):
            camera, imports = self.boot({WORKERS: "1", RECEIVERS: flag})
            self.assertIsNone(camera["WORKERS"].control)
            self.assertTrue(camera["WORKERS"].closed)
            self.assertEqual(camera["RECEIVERS"] is not None, flag == "1")
            self.assertEqual("research.live_probe_control.peers.receiver_bridge" in imports, flag == "1")

    def test_invalid_or_incompatible_flags_fail_closed(self):
        for flags in ({WORKERS: "yes"}, {RECEIVERS: "1"}, {RECEIVERS: "yes"},
                      {WORKERS: "1", "PIXELATED_STAGE_TRACE": "1"}):
            with self.subTest(flags=flags), self.assertRaises(ValueError):
                self.boot(flags)
