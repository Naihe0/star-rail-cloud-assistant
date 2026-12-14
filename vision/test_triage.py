"""Offline proposals are cached by checkpoint and screenshot, never used as labels."""
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from PIL import Image

import dataset
import review
import triage


class TriageTest(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.home = Path(temporary.name)
        self.data = self.home / "data"
        state = {"run_id": "sample", "val_sessions": ["2001-01-01"]}
        (self.home / "last-completed.json").write_text(json.dumps(state))
        run = self.home / "runs/sample"
        self.weights = run / "weights/best.pt"
        self.weights.parent.mkdir(parents=True)
        self.weights.write_bytes(b"fake-checkpoint")
        report = {"checkpoint_sha256": hashlib.sha256(self.weights.read_bytes()).hexdigest(),
                  "classes": [{"class": "stellar_jade_icon"}], "imgsz": 768, "operating_confidence": .25}
        (run / "validation_report.json").write_text(json.dumps(report))

    def add(self, color, session="2001-01-02"):
        path = self.home / "frame.png"
        Image.new("RGB", (200, 100), color).save(path)
        return dataset.collect(self.data, path, session)["id"]

    def test_cached_suggestions_keep_reviews_separate_and_hide_held_out_session(self):
        heldout = self.add("yellow", "2001-01-01")
        self.assertEqual(heldout, self.add("yellow"))
        pending = self.add("red")
        self.add("green")
        self.add("pink", "2001-01-03")
        box = {"class": 0, "xyxy": [.25, 0, .75, .5], "score": .86}
        with patch.object(triage, "load_detector", return_value=("model", "cpu")) as loader, \
             patch.object(triage, "predict_boxes", side_effect=lambda _, image, **kw:
                          [box] if image.getpixel((0, 0))[0] > 200 else []) as predict:
            output = triage.triage(self.home, "2001-01-02")
            self.assertEqual((output["eligible"], output["above_threshold"]), (2, 1))
            self.assertEqual(predict.call_count, 2)
            loader.reset_mock()
            self.assertEqual(triage.triage(self.home, "2001-01-02")["cached"], 2)
            loader.assert_not_called()
        summary = Path(output["summary"])
        found = json.loads(summary.read_text())["items"][0]
        self.assertTrue(Path(found["preview"]).exists())
        items = review.suggested_queue(self.data, summary, 3)
        self.assertEqual([item["id"] for item in items], [pending])
        self.assertEqual(items[0]["draft"], [["stellar_jade_icon", .5, .25, .5, .5]])
        self.assertEqual(dataset.overview(self.data)["pending"], 4)
        dataset.annotate(self.data, pending, [])
        self.assertEqual(review.suggested_queue(self.data, summary, 3), [])

    def test_checksum_validation_precedes_model_loading(self):
        self.weights.write_bytes(b"changed")
        with patch.object(triage, "load_detector") as load:
            with self.assertRaisesRegex(ValueError, "校验失败"):
                triage.triage(self.home)
            load.assert_not_called()

    def test_only_dark_checked_weekly_slots_are_set_aside_without_a_label(self):
        path = self.home / "checked.png"
        image = Image.new("RGB", (1200, 630), "#282622")
        image.paste("#c2a573", (221, 292, 245, 297))
        image.save(path)
        key = dataset.collect(self.data, path, "2001-01-02")["id"]
        box = {"class": 0, "xyxy": [221/1200, 287/630, 245/1200, 311/630], "score": .7}
        self.assertTrue(triage.likely_covered(image, box))
        self.assertFalse(triage.likely_covered(image, {**box, "xyxy": [.3, .46, .32, .5]}))
        image.paste("#50a5fa", (221, 298, 245, 303))
        self.assertFalse(triage.likely_covered(image, box))
        with patch.object(triage, "load_detector", return_value=("model", "cpu")), \
             patch.object(triage, "predict_boxes", return_value=[box]):
            result = triage.triage(self.home)
        self.assertEqual(result["obscured_frames"], 1)
        summary = Path(result["summary"])
        self.assertEqual(json.loads(summary.read_text())["obscured"][0]["id"], key)
        self.assertEqual(review.suggested_queue(self.data, summary, 10), [])
        self.assertEqual(dataset.overview(self.data)["pending"], 1)

    def test_preview_pages_split_large_lists_and_keep_the_last_partial_row(self):
        self.add("green")
        proposals = [{"class": 0, "xyxy": [.2, .1, .3, .3], "score": .8}] * 17
        with patch.object(triage, "load_detector", return_value=("model", "cpu")), \
             patch.object(triage, "predict_boxes", return_value=proposals):
            report = triage.triage(self.home)
        self.assertEqual(len(report["sheets"]), 2)
        for path, height in zip(report["sheets"], (544, 136)):
            with Image.open(path) as image:
                self.assertEqual(image.size, (1056, height))
                self.assertEqual(image.format, "JPEG")
        self.assertEqual(triage.review_sheets(self.home, []), [])

    def test_similar_frames_are_ranked_after_representative_but_remain_reviewable(self):
        self.add((140, 140, 140))
        self.add((141, 141, 141))
        proposals = [[{"class": 0, "xyxy": [.1, .1, .2, .2], "score": score}] for score in [.2, .9]]
        with patch.object(triage, "load_detector", return_value=("model", "cpu")), \
             patch.object(triage, "predict_boxes", side_effect=proposals):
            report = triage.triage(self.home)
        self.assertEqual((report["candidates"], report["distinct_previews"], report["above_threshold"]), (2, 1, 1))
        first, second = json.loads(Path(report["summary"]).read_text())["items"]
        self.assertEqual(first["score"], .9)
        self.assertEqual(second["similar_to"], first["id"])
