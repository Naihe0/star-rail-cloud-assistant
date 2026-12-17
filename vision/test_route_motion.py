"""Tests use synthetic tiles, no game assets or live client."""
import unittest
from unittest.mock import patch

try:
    import numpy as np
    import route_motion as motion
except ModuleNotFoundError as exc:
    if exc.name not in ("cv2", "numpy"):
        raise
    motion = None


@unittest.skipIf(motion is None, "optional OpenCV vision environment")
class MotionTests(unittest.TestCase):
    def setUp(self):
        self.rng = np.random.default_rng(835)
        self.source = self.rng.integers(0, 256, (360, 640), dtype=np.uint8)

    def test_direction_and_repeated_frames(self):
        for turn in (1, -1):
            shifted = np.roll(self.source, -46 * turn, axis=1)
            self.assertEqual(motion.camera_pan(self.source, shifted, turn), 46)
            self.assertIsNone(motion.camera_pan(self.source, shifted, -turn))
            self.assertIsNone(motion.camera_pan(self.source, self.source, turn))

    def test_needs_both_sides_and_unique_matches(self):
        one_side = self.source.copy()
        one_side[:, :320] = np.roll(one_side[:, :320], 41, axis=1)
        repeating = np.tile(self.source[:, :32], (1, 20))
        for a, b in [(self.source, one_side), (self.source, self.source[::-1].copy()),
                     (repeating, np.roll(repeating, 44, axis=1))]:
            self.assertIsNone(motion.camera_pan(a, b, -1))

    def test_missing_flow_does_not_authorize_a_walk(self):
        shifted = np.roll(self.source, -44, axis=1)
        with patch.object(motion, "estimate", return_value=[None, None]):
            self.assertEqual(motion.measure(self.source, shifted), [None, None])
            self.assertEqual(motion.measure(self.source, shifted, 1), [44., None])
            self.assertEqual(motion.measure(self.source, shifted, -1), [None, None])
        with patch.object(motion, "estimate", return_value=[50., 50.]):
            self.assertEqual(motion.measure(self.source, shifted, -1), [None, None])
            self.assertEqual(motion.measure(self.source, self.source, 1), [None, None])
            self.assertEqual(motion.measure(self.source, shifted), [50., 50.])
