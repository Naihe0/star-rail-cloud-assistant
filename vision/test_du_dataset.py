"""Exercise the DU detector export without local game images or model weights."""
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

try:
    from . import du_dataset
except ImportError:
    import du_dataset

try:
    import numpy
    import yaml
    from PIL import Image
except ImportError:
    has_dependencies = False
else:
    has_dependencies = True


requires_vision = unittest.skipUnless(has_dependencies, "DU snapshots require Pillow, NumPy and PyYAML")
CLASSES = ["door", "enemy", "chest", "entity"]
BOXES = [[name, i / 4, .25, (i + 1) / 4, .75] for i, name in enumerate(CLASSES)]


@requires_vision
class DuLabelTest(unittest.TestCase):
    def test_class_order_and_corner_to_center_conversion(self):
        for i, box in enumerate(BOXES):
            self.assertEqual(du_dataset.label(box),
                             f"{i} {(i + .5) / 4:.8f} 0.50000000 0.25000000 0.50000000")
        self.assertEqual(du_dataset.label(["door", 0, 0, 1, 1]),
                         "0 0.50000000 0.50000000 1.00000000 1.00000000")

    def test_rejects_unknown_malformed_empty_and_unbounded_boxes(self):
        for box in [["unknown", 0, 0, 1, 1], ["door", 0, 0, 1], ["chest", 0, 0, 1, 1, 1],
                    ["door", False, 0, 1, 1], ["enemy", "0", 0, 1, 1], ["door", 0, None, 1, 1],
                    ["door", -.01, 0, 1, 1], ["entity", 0, 0, 1.01, 1], ["enemy", .6, 0, .5, 1],
                    ["enemy", 0, 0, 0, 1], ["chest", 0, .5, 1, .5], ["entity", 0, .7, 1, .5],
                    ["door", float("nan"), 0, 1, 1], ["door", 0, 0, 1, float("inf")]]:
            with self.subTest(box=box), self.assertRaises(ValueError):
                du_dataset.label(box)


@requires_vision
class DuSnapshotTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.root = self.base / "views"
        self.root.mkdir()
        self.out = self.base / "snapshot"
        self.train = self.frame("训练.jpg", 20, "first", BOXES)
        self.val = self.frame("held.jpg", 200, "last", BOXES[:1])

    def frame(self, name, shade, group, boxes, size=(160, 90), kind="JPEG"):
        Image.new("RGB", size, (shade,) * 3).save(self.root / name, format=kind)
        return dict(file=name, group=group, boxes=boxes)

    def write_rows(self, name, rows):
        path = self.base / name
        path.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8-sig")
        return path

    def export(self, rows, held=frozenset({"last"})):
        return du_dataset.snapshot([self.write_rows("list.json", rows)], self.root, self.out, held)

    def test_group_holdout_prioritizes_validation_across_files_and_filters_duplicates(self):
        exact = self.frame("exact.jpg", 200, "first", BOXES)
        near = self.frame("near.jpg", 202, "first", BOXES)
        self.assertNotEqual((self.root / "near.jpg").read_bytes(), (self.root / "held.jpg").read_bytes())
        negative = self.frame("background.jpg", 90, "last", [])
        second = self.frame("second.jpg", 140, "second", BOXES[1:2])
        files = [self.write_rows("a.json", [self.train, exact, near, negative]),
                 self.write_rows("b.json", [self.val, second])]
        result = du_dataset.snapshot(files, self.root, self.out, {"last", "second"})
        self.assertEqual(result["excluded"], 2)
        self.assertEqual(result["counts"], {"train": dict(frames=1, door=1, enemy=1, chest=1, entity=1),
                                            "val": dict(frames=3, door=1, enemy=1)})
        manifest = json.loads((self.out / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(set(manifest["excluded"]), {"near.jpg", "exact.jpg"})
        self.assertEqual(manifest["counts"], result["counts"])
        self.assertEqual(len(manifest["frames"]), 4)
        for row in manifest["frames"]:
            split = "train" if row["group"] == "first" else "val"
            self.assertEqual(row["split"], split)
            raw = (self.root / row["file"]).read_bytes()
            digest = hashlib.sha256(raw).hexdigest()
            self.assertEqual(row["sha256"], digest)
            self.assertEqual((self.out / "images" / split / (digest + ".jpg")).read_bytes(), raw)
            saved = (self.out / "labels" / split / (digest + ".txt")).read_text(encoding="ascii")
            self.assertEqual(saved.splitlines(), [du_dataset.label(b) for b in row["boxes"]])
        config = yaml.safe_load((self.out / "data.yaml").read_text(encoding="utf-8"))
        self.assertEqual(config, dict(names=CLASSES, path=self.out.resolve().as_posix(),
                                      train="images/train", val="images/val"))

    def test_requires_valid_holdout_each_training_class_and_validation_positives(self):
        for held in [set(), {"missing"}, {"last", "missing"}, {"last", "first"}]:
            with self.subTest(held=held), self.assertRaises(ValueError):
                self.export([self.train, self.val], held)
            self.assertFalse(self.out.exists())
        for i in range(4):
            with self.subTest(missing=CLASSES[i]), self.assertRaises(ValueError):
                self.export([dict(self.train, boxes=BOXES[:i] + BOXES[i+1:]), self.val])
            self.assertFalse(self.out.exists())
        with self.assertRaises(ValueError):
            self.export([self.train, dict(self.val, boxes=[])])
        self.assertFalse(self.out.exists())

    def test_filtering_must_not_remove_last_training_positive(self):
        near = self.frame("last-class.jpg", 201, "first", BOXES[-1:])
        with self.assertRaises(ValueError):
            self.export([dict(self.train, boxes=BOXES[:-1]), near, self.val])
        self.assertFalse(self.out.exists())

    def test_rejects_invalid_rows_and_non_viewport_images(self):
        for change in [dict(group=""), dict(group=1), dict(boxes=None), dict(boxes=[["door", 0, 0, 0, 1]]),
                       self.frame("wrong.jpg", 32, "first", BOXES, kind="PNG"),
                       self.frame("portrait.jpg", 32, "first", BOXES, size=(90, 160)),
                       self.frame("wide.jpg", 32, "first", BOXES, size=(400, 90))]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.export([dict(self.train, **change), self.val])
            self.assertFalse(self.out.exists())

    def test_paths_must_exist_and_stay_inside_root(self):
        outside = self.base / "outside.jpg"
        outside.write_bytes((self.root / self.train["file"]).read_bytes())
        for path in ["../outside.jpg", str(outside.resolve())]:
            with self.subTest(path=path), self.assertRaises(ValueError):
                self.export([dict(self.train, file=path), self.val])
        with self.assertRaises(FileNotFoundError):
            self.export([dict(self.train, file="missing.jpg"), self.val])
        self.assertFalse(self.out.exists())

    def test_never_overwrites_an_existing_snapshot(self):
        self.export([self.train, self.val])
        previous = (self.out / "manifest.json").read_bytes()
        with self.assertRaises(FileExistsError):
            self.export([self.train, self.val])
        self.assertEqual((self.out / "manifest.json").read_bytes(), previous)

    def test_rechecks_image_digest_before_publishing_manifest(self):
        original = Path.read_bytes
        target = (self.root / self.val["file"]).resolve()

        def read(path):
            raw = original(path)
            if path == target and self.out.exists():
                return raw + b"changed"
            return raw

        with patch.object(Path, "read_bytes", read), self.assertRaises(ValueError):
            self.export([self.train, self.val])
        self.assertFalse((self.out / "manifest.json").exists())
        self.assertFalse((self.out / "data.yaml").exists())


if __name__ == "__main__":
    unittest.main()
