"""Only synthetic bytes and local ephemeral descriptors reach this protocol."""
import hashlib
import multiprocessing
import socket
import unittest

from research.scenario_harness.private_approval_channel import consume_once, serve_once


def owner_process(channel):
    serve_once(channel, b"synthetic scope", lambda: True)


class ChannelTests(unittest.TestCase):
    def test_descriptor_passed_to_separate_process_is_one_shot(self):
        owner, runner = socket.socketpair()
        process = multiprocessing.get_context("spawn").Process(target=owner_process, args=(owner,))
        process.start()
        owner.close()
        try:
            self.assertTrue(consume_once(runner, b"synthetic scope"))
            self.assertFalse(consume_once(runner, b"synthetic scope"))
        finally:
            process.join(5)
            if process.is_alive():
                process.kill()
                process.join()
        self.assertEqual(process.exitcode, 0)

    def test_no_command_or_extended_frame_can_spend(self):
        for request in (b"issue", b"revoke", hashlib.sha256(b"fixture").digest() + b"!"):
            owner, runner = socket.socketpair()
            with runner:
                runner.sendall(request)
                runner.shutdown(socket.SHUT_WR)
                serve_once(owner, b"fixture", lambda: self.fail("unexpected spend"))
                self.assertEqual(runner.recv(2), b"N")
