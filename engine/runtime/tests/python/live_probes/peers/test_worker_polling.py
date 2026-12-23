"""Exercise the real worker polling loop with an offline supervisor."""
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[4]))
from research.live_probe_control.peers.camera_workers import CameraWorkers, Slot

PROFILE = {"id": "balanced", "fps": 30, "bitrate_kbps": 1500}


class WorkerPollingTests(unittest.TestCase):
    def drive(self, slot, poll):
        owner = MagicMock(state="playing", pending=[])
        owner.close.return_value = True
        now = [0]

        def step():
            events = poll(owner, now[0])
            now[0] += 75_000_000
            if now[0] > 300_000_000:
                owner.state = "closed"
            return events

        owner.poll.side_effect = step
        service = CameraWorkers(PROFILE, "[]", 1, factory=lambda **_: owner)
        with patch("time.monotonic_ns", side_effect=lambda: now[0]):
            service._run(slot)
        self.assertTrue(slot.done.is_set())
        self.assertTrue(slot.cleanup_ok)
        owner.close.assert_called_once()
        return owner

    def test_passive_poll_forwards_snapshots_without_control_messages(self):
        slot = Slot("peer", "sdp")
        owner = self.drive(slot, lambda _, now: [{"kind": "snapshot", "body": {"t": now}}])
        self.assertIsNone(slot.failure)
        self.assertEqual(slot.events.qsize(), 5)
        owner.probe.assert_not_called()
        owner.probe_heartbeat.assert_not_called()
        owner.probe_cancel.assert_not_called()

    def test_unbound_result_fails_closed_and_reaps(self):
        slot = Slot("peer", "sdp")
        self.drive(slot, lambda *_: [{"kind": "probe_result", "body": {}}])
        self.assertEqual(slot.failure, "worker_failed")

    def test_queued_operation_preserves_heartbeat_cancel_and_result_order(self):
        operation = MagicMock(request=SimpleNamespace(request_id="req"), expires_ns=10**9, body={})
        operation.cancelled.is_set.return_value = False
        operation.done.is_set.return_value = False
        operation.lease.return_value = {"sequence": 1, "observed_ns": 0}
        slot = Slot("peer", "sdp", operation=operation, receiver_delivery_sent=[])
        result = {"request_id": "req"}

        def poll(owner, now):
            if now == 0:
                operation.lease.return_value = {"sequence": 2, "observed_ns": 1}
            if now == 150_000_000:
                operation.cancelled.is_set.return_value = True
            return [{"kind": "probe_result", "body": result}] if now == 300_000_000 else []

        owner = self.drive(slot, poll)
        self.assertIsNone(slot.failure)
        owner.probe.assert_called_once_with({"receiver": {"sequence": 1, "observed_ns": 0}})
        owner.probe_heartbeat.assert_called_once_with("req", {"sequence": 2, "observed_ns": 1})
        owner.probe_cancel.assert_called_once_with("req")
        operation.finish.assert_called_once_with(result)
        self.assertEqual([r["queued_ns"] for r in slot.receiver_delivery_sent], [0, 150_000_000])
