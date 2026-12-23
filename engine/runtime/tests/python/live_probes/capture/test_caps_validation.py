"""Shared negotiated-caps validation used by the controller fault regression."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[4]))
from research.live_probe_control.capture.caps_validation import exact_fps


class CapsValidationTests(unittest.TestCase):
    def test_fractional_or_wrong_dimension_caps_rejected(self):
        class Fields:
            fps = (True, 30, 1)
            width = 640

            def get_fraction(self, _):
                return self.fps

            def get_value(self, name):
                return self.width if name == "width" else 360

        class Caps:
            def get_size(self):
                return 1

            def get_structure(self, _):
                return fields

        fields = Fields()
        self.assertEqual(exact_fps(Caps()), 30)
        for value in ((True, 30000, 1001), (False, 30, 1), (True, 15, 1)):
            fields.fps = value
            with self.assertRaises(ValueError):
                exact_fps(Caps())
        fields.fps = (True, 30, 1)
        fields.width = 1280
        with self.assertRaises(ValueError):
            exact_fps(Caps())

    def test_missing_caps_rejected(self):
        with self.assertRaises(ValueError):
            exact_fps(None)
