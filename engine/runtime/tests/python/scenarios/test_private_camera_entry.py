"""Recorder-off checks for the dedicated camera bootstrap."""

import socket
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from private_camera_entry import run_private_camera
from research.scenario_harness.private_approval_channel import OwnerApproval


class PrivateCameraEntryTests(unittest.TestCase):
    def test_connected_descriptor_reaches_real_one_use_service(self):
        previous_argv = sys.argv
        owner, runner = socket.socketpair()
        scope = b"synthetic camera bootstrap scope"
        approval = OwnerApproval(scope, 2, clock_ns=lambda: 1)
        thread = threading.Thread(target=approval.serve, args=(owner,))
        thread.start()
        with tempfile.TemporaryDirectory() as directory:
            fake_camera = object()

            def fake_run(path, *, init_globals, run_name):
                self.assertEqual(Path(path).name, "camera.py")
                self.assertEqual(run_name, "__main__")
                self.assertEqual(sys.argv, [path, "--private-native-witness-fd=3"])
                factory = init_globals["_operator_private_campaign_factory"]
                service = factory(fake_camera, directory)
                self.assertIs(service.camera, fake_camera)
                self.assertFalse(service.thread.is_alive())
                self.assertTrue(service.consume_private_grant(scope))
                self.assertFalse(service.consume_private_grant(scope))
                self.assertEqual(list(Path(directory).iterdir()), [])

            try:
                with patch("private_camera_entry.runpy.run_path", side_effect=fake_run) as start:
                    run_private_camera(runner)
                start.assert_called_once()
            finally:
                runner.close()
                thread.join(3)
        self.assertFalse(thread.is_alive())
        self.assertIs(sys.argv, previous_argv)

    def test_unconnected_socket_never_loads_camera(self):
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as channel:
            with patch("private_camera_entry.runpy.run_path") as start:
                with self.assertRaises(OSError):
                    run_private_camera(channel)
                start.assert_not_called()
        self.assertEqual(channel.fileno(), -1)
