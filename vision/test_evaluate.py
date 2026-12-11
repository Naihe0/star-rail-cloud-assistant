import unittest
from evaluate import iou, review


class DetectionReviewTests(unittest.TestCase):
    def test_duplicates_class_mismatch_and_unobserved_labels(self):
        box = [0.2, 0.4, 0.5, 0.7]
        gold = {"class": 0, "xyxy": box}
        frames = [{"id": "a", "truth": [gold], "predictions": [
            {**gold, "score": 0.8}, {**gold, "score": 0.7}, {**gold, "class": 1, "score": 0.6}]},
            {"id": "b", "truth": [gold], "predictions": [{**gold, "score": 0.12}]}]
        rows, examples = review(frames, ["jade", "prompt"], 0.25)
        self.assertEqual((rows[0]["tp"], rows[0]["fp"], rows[0]["fn"]), (1, 1, 1))
        self.assertAlmostEqual(rows[0]["ap50"], (51 + 50 * 2 / 3) / 101)
        self.assertIsNone(rows[1]["ap50"])
        self.assertEqual(rows[1]["fp"], 1)
        self.assertEqual(examples[1]["missed_ground_truth_indices"], [0])

    def test_no_predictions_and_empty_frame(self):
        box = [0.1, 0.1, 0.2, 0.2]
        row = {"id": "one", "truth": [{"class": 0, "xyxy": box}], "predictions": []}
        empty = {"id": "two", "truth": [], "predictions": []}
        rows, examples = review([row, empty], ["target"], 0.25)
        self.assertEqual(rows[0]["ap50"], 0)
        self.assertEqual(rows[0]["recall"], 0)
        self.assertIsNone(rows[0]["precision"])
        self.assertEqual(examples[1]["false_positives"], 0)
        self.assertEqual(iou(box, [0.5, 0.5, 0.7, 0.7]), 0)


if __name__ == "__main__":
    unittest.main()
