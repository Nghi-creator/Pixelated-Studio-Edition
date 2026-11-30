"""Invented terminal delivery race; no native collection or report trimming."""

import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from research.physical_challenges.receiver_quiescence import MARKER, METHOD, ReceiverQuiescence


class ReceiverQuiescenceTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / MARKER
        self.now = 0
        self.gate = ReceiverQuiescence(self.directory.name, clock=lambda: self.now)
        self.bridge = SimpleNamespace(
            records={"first": SimpleNamespace(binding_id="a" * 64)},
            delivery=[dict(sequence=0, accepted=True)],
        )
        self.receipt = dict(method=METHOD, binding_id="a" * 64, sequence=1)

    def publish(self):
        self.path.write_text(json.dumps(self.receipt))

    def test_pending_last_report_yields_until_actual_native_callback_arrives(self):
        self.assertIsNone(self.gate.poll(self.bridge))
        self.publish()
        self.assertIsNone(self.gate.poll(self.bridge))
        # The pending native callback runs between GLib ticks. Nothing is trimmed.
        self.now = 25_000_000
        self.bridge.delivery.append(dict(sequence=1, accepted=True))
        self.assertEqual(self.gate.poll(self.bridge), self.receipt)
        self.assertEqual(len(self.bridge.delivery), 2)

    def test_missing_tail_never_becomes_success_by_waiting_beyond_budget(self):
        self.publish()
        for now in (-1, 750_000_000):
            self.now = now
            with self.assertRaises(ValueError):
                self.gate.poll(self.bridge)

    def test_foreign_binding_or_extra_report_fails_instead_of_discarding_data(self):
        self.publish()
        self.bridge.records["first"].binding_id = "b" * 64
        with self.assertRaises(ValueError):
            self.gate.poll(self.bridge)
        self.bridge.records["first"].binding_id = "a" * 64
        self.bridge.delivery.extend(
            [dict(sequence=1, accepted=True), dict(sequence=2, accepted=True)]
        )
        with self.assertRaises(ValueError):
            self.gate.poll(self.bridge)

    def test_gap_rejection_and_rejected_report_remain_failures(self):
        self.publish()
        for rows in ([dict(sequence=1, accepted=True)], [dict(sequence=0, accepted=False)]):
            self.bridge.delivery = rows
            with self.assertRaises(ValueError):
                self.gate.poll(self.bridge)

    def test_malformed_oversized_duplicate_and_symlink_markers_fail(self):
        self.publish()
        for text in ("{}", "x" * 513, json.dumps(self.receipt)[:-1] + ',"sequence":1}'):
            self.path.write_text(text)
            with self.assertRaises(ValueError):
                self.gate.poll(self.bridge)
        self.path.unlink()
        self.path.symlink_to(Path(self.directory.name) / "elsewhere")
        with self.assertRaises(ValueError):
            self.gate.poll(self.bridge)


if __name__ == "__main__":
    unittest.main()
