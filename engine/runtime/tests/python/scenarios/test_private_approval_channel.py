"""Only synthetic bytes and local ephemeral descriptors reach this protocol."""
import hashlib
import multiprocessing
import socket
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from research.scenario_harness.campaign import CampaignService
from research.scenario_harness.private_approval_channel import (
    OwnerApproval, PrivateApprovalConsumer, consume_once, serve_once,
)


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

    def paired_attempt(self, approval, scope):
        owner, runner = socket.socketpair()
        consumer = PrivateApprovalConsumer(runner)
        thread = threading.Thread(target=approval.serve, args=(owner,))
        thread.start()
        try:
            result = consumer(scope)
            self.assertFalse(consumer(scope))
        finally:
            consumer.close()
            thread.join(3)
            self.assertFalse(thread.is_alive())
        return result

    def test_owner_rejects_wrong_scope_and_spends_exactly_once(self):
        approval = OwnerApproval(b"exact", 2, clock_ns=lambda: 1)
        self.assertFalse(self.paired_attempt(approval, b"different"))
        self.assertTrue(self.paired_attempt(approval, b"exact"))
        self.assertFalse(self.paired_attempt(approval, b"exact"))

    def test_owner_rejects_expired_and_revoked_approval(self):
        self.assertFalse(self.paired_attempt(OwnerApproval(b"scope", 1, clock_ns=lambda: 1), b"scope"))
        revoked = OwnerApproval(b"scope", 2, clock_ns=lambda: 1)
        revoked.revoke()
        self.assertFalse(self.paired_attempt(revoked, b"scope"))

    def test_closing_before_spend_leaves_no_usable_runner_channel(self):
        owner, runner = socket.socketpair()
        with owner:
            consumer = PrivateApprovalConsumer(runner)
            consumer.close()
            self.assertFalse(consumer(b"scope"))
            self.assertEqual(owner.recv(1), b"")
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as unconnected:
            with self.assertRaisesRegex(ValueError, "connected local"):
                PrivateApprovalConsumer(unconnected)

    def test_operator_service_does_not_process_ordinary_campaigns(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp).resolve()
            request = path / "request.json"
            request.write_bytes(b"{}")
            request.chmod(0o600)
            owner, runner = socket.socketpair()
            with owner, patch("research.scenario_harness.campaign.decode") as decode:
                service = CampaignService.from_private_approval_stream(object(), path, runner)
                try:
                    service.start()
                    service.thread.join(3)
                    self.assertFalse(service.thread.is_alive())
                    decode.assert_not_called()
                    self.assertEqual((path / "service-error.json").read_bytes(), b'{"error":"campaign_failed"}\n')
                finally:
                    self.assertTrue(service.close())
                self.assertEqual(owner.recv(1), b"")
        self.assertIsNone(CampaignService(object(), "/unused").consume_private_grant)


    def test_private_service_routes_exact_scope_to_owner_without_a_synthetic_runtime(self):
        from research.scenario_harness.campaign import SUBMISSIONS
        from research.scenario_harness.manifest_export import json_bytes
        from scenarios.test_scenario_campaign import plan

        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp).resolve()
            payload = plan()
            request = path / SUBMISSIONS["submit-one-healthy"]
            request.write_bytes(json_bytes(payload))
            request.chmod(0o600)
            scope = b"synthetic test of service-to-owner wiring"
            approval = OwnerApproval(scope, 2, clock_ns=lambda: 1)
            owner, runner = socket.socketpair()
            thread = threading.Thread(target=approval.serve, args=(owner,))
            service = CampaignService.from_private_approval_stream(object(), path, runner)
            calls = []

            def observe(camera, directory, approved_plan, browser_directory, *,
                        runtime_factory, consume_grant, cancelled):
                calls.append((approved_plan, runtime_factory, cancelled(), consume_grant(scope),
                              consume_grant(scope)))

            with patch("research.scenario_harness.private_healthy_host.run_private_healthy", observe):
                thread.start()
                service.start()
                try:
                    service.thread.join(3)
                    self.assertFalse(service.thread.is_alive())
                    self.assertEqual(calls, [(payload, None, False, True, False)])
                    self.assertFalse((path / "service-error.json").exists())
                finally:
                    service.close()
                    thread.join(3)
                    self.assertFalse(thread.is_alive())
