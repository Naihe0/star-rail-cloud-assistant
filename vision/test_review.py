"""Headless checks for the labeler's fit and coordinate conversion."""
import unittest
from types import SimpleNamespace
from unittest.mock import Mock

if __package__:
    from .review import Reviewer, fit_image
else:
    from review import Reviewer, fit_image


class ReviewGeometryTest(unittest.TestCase):
    def test_reverse_drag_inside_letterbox_uses_image_coordinates(self):
        review = Reviewer.__new__(Reviewer)
        review.rect = fit_image((400, 200), (100, 100))
        self.assertEqual(review.rect, (0, 25, 100, 50))
        review.image = SimpleNamespace(width=400, height=200)
        review.canvas = Mock()
        review.paint_boxes = Mock()
        review.label = Mock()
        review.label.get.return_value = "stellar_jade_icon"
        review.boxes = []
        review.press(SimpleNamespace(x=75, y=50))
        review.release(SimpleNamespace(x=25, y=0))
        self.assertEqual(review.boxes, [["stellar_jade_icon", 0.5, 0.25, 0.5, 0.5]])
        review.press(SimpleNamespace(x=30, y=24))
        self.assertIsNone(review.anchor)


if __name__ == "__main__":
    unittest.main()
