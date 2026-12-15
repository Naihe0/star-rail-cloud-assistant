"""Synthetic, offline checks for the read-only review tool. No .pt is loaded."""
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

if __package__:
    from . import ui_review as ui
else:
    import ui_review as ui

try:
    import numpy
    import yaml
    from PIL import Image
except ImportError:
    available = False
else:
    available = True

A = [.61, .045, .69, .09]
B = [.70, .045, .80, .09]
C = [.56, .76, .79, .82]
BOXES = [[label, *coords] for label, coords in zip(ui.NAMES, (A, B, C))]


def box(cid, coords, score=.8):
    return {"class": cid, "xyxy": coords, "score": score}


def row(name, boxes=BOXES):
    return {"group": name, "file": name + ".jpg", "boxes": boxes}


class ManifestTest(unittest.TestCase):
    def test_reviewed_pairs_only(self):
        for rows in [[], [None], [row("x", BOXES[1:])], [row("x", BOXES[:1])],
                     [row("x", BOXES + BOXES[:1])], [row(" ", [])], [row("x", [["invalid", *A]])],
                     [row("x", [[ui.NAMES[0], *B], [ui.NAMES[1], *A]])],
                     [row("x", [[ui.NAMES[2], -1, .1, .3, .5]])]]:
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                ui.validate_rows(rows)
        self.assertEqual(len(ui.validate_rows([row("x"), row("negative", [])])), 2)

    def test_checkpoint_scope_classes_and_hash(self):
        with TemporaryDirectory() as folder:
            directory = Path(folder) / "run"
            directory.mkdir()
            checkpoint = directory / "fake.pt"
            checkpoint.write_bytes(b"synthetic")
            report = {"classes": [{"class": c} for c in ui.NAMES], "checkpoint": checkpoint.name,
                      "evaluation_only": False, "imgsz": 512, "operating_confidence": .35,
                      "checkpoint_sha256": hashlib.sha256(checkpoint.read_bytes()).hexdigest()}
            (directory.parent / "fake.pt").write_bytes(checkpoint.read_bytes())
            path = directory / "validation_report.json"
            path.write_text(json.dumps(report))
            self.assertEqual(ui.check_run(directory)[1], checkpoint.resolve())
            for key, value in [("checkpoint", "../fake.pt"), ("classes", list(reversed(report["classes"]))),
                               ("checkpoint_sha256", "wrong"), ("imgsz", 999),
                               ("operating_confidence", True), ("evaluation_only", True)]:
                path.write_text(json.dumps({**report, key: value}))
                with self.subTest(key=key), self.assertRaises(ValueError):
                    ui.check_run(directory)


@unittest.skipUnless(available, "UI review requires Pillow, NumPy and PyYAML")
class ReviewTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.frame = Image.new("RGB", (960, 540), "white")
        self.frame.save(self.root / "test.jpg")
        self.pred = [box(0, A), box(1, B), box(2, C)]

    def test_uncertain_or_partial_counters_and_invalid_detections_are_rejected(self):
        a, b, _ = self.pred
        for items in [[a], [b], [a, a, b], [a, b, b], [b, box(0, A, .349)],
                      [b, box(0, [.35, .02, .44, .07])], [box(0, B), box(1, A)],
                      [None, {}, box(1, None), box(99, A), box(2, [0, 1, 2, 3]), box(2, C, float("nan"))]]:
            with self.subTest(items=items):
                self.assertEqual(ui.review_regions(self.frame, items, .35), [])
        for bad in [float("nan"), 0, True, "1", 1.1]:
            with self.assertRaises(ValueError):
                ui.review_regions(self.frame, self.pred, bad)

    def test_button_rules_reject_dark_short_top_or_crowded_rows(self):
        pill = self.pred[-1]
        self.assertEqual(ui.review_regions(Image.new("RGB", self.frame.size), [pill], .35), [])
        for boxes in [[box(2, [.7, .76, .82, .82])], [box(2, [.4, .1, .62, .16])], [pill] * 5]:
            self.assertEqual(ui.review_regions(self.frame, boxes, .35), [])

    def test_crops_carry_no_text_or_action_semantics(self):
        result = ui.suggest(self.root / "test.jpg", lambda im: self.pred, .35, self.root)
        self.assertTrue(result["readOnly"])
        self.assertEqual([r["kind"] for r in result["regions"]], ["counters", "button"])
        for part in result["regions"]:
            self.assertEqual(set(part), {"kind", "file", "xyxy", "readOnly"})
            self.assertTrue(part["readOnly"])
            with Image.open(self.root / part["file"]) as crop:
                self.assertEqual(crop.format, "JPEG")
                self.assertLess(crop.width, self.frame.width)
                self.assertLess(crop.height, self.frame.height)
        with self.assertRaises(FileExistsError):
            ui.suggest(self.root / "test.jpg", lambda im: self.pred, .35, self.root)

    def test_heldout_integrity_and_proposal_coverage(self):
        dev, val = self.root / "dev.json", self.root / "val.json"
        for name, light in [("train", 5), ("val", 125), ("similar", 126)]:
            Image.new("RGB", self.frame.size, (light,) * 3).save(self.root / (name + ".jpg"))
        dev.write_text(json.dumps([row("train"), row("val")]))
        base = self.root / "snapshot"
        ui.snapshot([dev], self.root, base, {"val"}, names=ui.NAMES)
        report = {"dataset": str(base/"data.yaml")}
        for split in ["train", "val"]:
            report[split + "_sha256"] = ui.load_split(base, split, 3)[1]
        for rows in [[row("train")], [row("val")], [row("similar")], [row("test"), row("test")]]:
            val.write_text(json.dumps(rows))
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                ui.heldout_rows(val, self.root, report)
        val.write_text(json.dumps([row("test")]))
        with self.assertRaises(ValueError):
            ui.heldout_rows(val, self.root, {**report, "val_sha256": "edited"})
        items = ui.heldout_rows(val, self.root, report)
        # A spurious small button hurts raw precision, not the reviewed crop.
        pred = self.pred + [box(2, [.19, .7, .23, .76])]
        stats = ui.evaluate_rows(items, lambda image: pred, .35, self.root)
        self.assertEqual(stats["classes"][2]["fp"], 1)
        self.assertEqual(stats["exact_frames"], 0)
        self.assertEqual(stats["coverage"], {"counters_expected": 1, "counters_covered": 1,
                                              "button_expected": 1, "button_covered": 1})
        self.assertLess(stats["counter_crop_bytes"], stats["counter_frame_bytes"])
        (self.root / "test.jpg").write_bytes(b"changed")
        with self.assertRaises(ValueError):
            ui.evaluate_rows(items, lambda image: pred, .35, self.root)
