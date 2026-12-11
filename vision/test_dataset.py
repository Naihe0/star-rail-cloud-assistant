import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from PIL import Image, PngImagePlugin

try:
    from . import dataset
except ImportError:
    import dataset


BOX = [["stellar_jade_icon", 0.5, 0.4, 0.1, 0.2]]


class DatasetTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.data = self.root / "data"

    def capture(self, color, session, boxes=None):
        path = self.root / f"{color}.png"
        Image.new("RGB", (48, 32), color).save(path)
        entry = dataset.collect(self.data, path, session)
        if boxes is not None:
            dataset.annotate(self.data, entry["id"], boxes)
        return entry

    def test_collect_is_idempotent_across_workers_and_strips_metadata(self):
        source = self.root / "potential-secret-filename.png"
        meta = PngImagePlugin.PngInfo()
        meta.add_text("Description", "private source metadata")
        Image.new("RGB", (1800, 900), "red").save(source, pnginfo=meta)
        with ThreadPoolExecutor(max_workers=4) as pool:
            outputs = list(pool.map(lambda _: dataset.collect(self.data, source, "one"), range(4)))
        self.assertEqual(sum(r["new"] for r in outputs), 1)
        first = outputs[0]
        self.assertEqual((first["width"], first["height"]), (1600, 800))
        stored = Path(first["path"]).read_bytes()
        self.assertEqual(hashlib.sha256(stored).hexdigest(), first["id"])
        self.assertNotIn(b"private source metadata", stored)
        self.assertEqual(dataset.overview(self.data)["pending"], 1)
        self.assertEqual(dataset.overview(self.data, True)["items"][0]["id"], first["id"])

    def test_review_has_explicit_negatives_and_immutable_history(self):
        sid = self.capture("red", "one")["id"]
        self.assertEqual(dataset.annotate(self.data, sid, [])["review"], 1)
        self.assertEqual(dataset.annotate(self.data, sid, [])["review"], 1)
        with self.assertRaisesRegex(ValueError, "replace"):
            dataset.annotate(self.data, sid, BOX)
        self.assertEqual(dataset.annotate(self.data, sid, BOX, replace=True)["review"], 2)
        self.assertEqual(dataset.inventory(self.data)[0]["boxes"], BOX)
        for invalid in [None, [[0, 0.5, 0.5, 0.1, 0.1]], [["stellar_jade_icon", False, 0.5, 0.1, 0.1]],
                        [["stellar_jade_icon", 0.0, 0.5, 0.4, 0.1]], [["stellar_jade_icon", 0.4, 0.5, 0, 0.1]],
                        [["stellar_jade_icon", float("nan"), 0.5, 0.2, 0.1]], BOX + BOX]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                dataset.annotate(self.data, sid, invalid, replace=True)

    def test_export_is_grouped_reviewed_only_and_quarantines_near_and_exact_duplicates(self):
        train = self.capture("#00ff00", "a", BOX)
        val = self.capture("#ee0000", "b", BOX)
        negative = self.capture("#0000dd", "b", [])
        self.capture("black", "a")
        near = self.capture("#ed0000", "a", BOX)
        shared = self.capture("#eeee00", "a", [])
        self.capture("#eeee00", "b")
        out = self.root / "version1"
        m = dataset.export_dataset(self.data, out, ["b"])
        self.assertEqual(m["counts"], {"train": {"images": 1, "negatives": 0, "boxes": 1},
                                       "val": {"images": 2, "negatives": 1, "boxes": 1}})
        self.assertEqual({r["id"] for r in m["excluded"]}, {near["id"], shared["id"]})
        self.assertEqual(m["pending_excluded"], 1)
        self.assertEqual({r["id"] for r in m["samples"]}, {train["id"], val["id"], negative["id"]})
        self.assertEqual((out / "labels" / "val" / (negative["id"] + ".txt")).read_text(), "")
        self.assertEqual((out / "labels" / "train" / (train["id"] + ".txt")).read_text().split(),
                         ["0", "0.5", "0.4", "0.1", "0.2"])
        self.assertEqual(json.loads((out / "data.yaml").read_text())["path"], out.resolve().as_posix())
        self.assertEqual(m, dataset.export_dataset(self.data, self.root / "version2", ["b"]))
        with self.assertRaisesRegex(ValueError, "new snapshot"):
            dataset.export_dataset(self.data, out, ["b"])

    def test_missing_evidence_refuses_to_publish(self):
        self.capture("black", "a", BOX)
        self.capture("white", "b", [])
        for val in [[], ["a"], ["b"], ["missing"]]:
            out = self.root / "snapshot"
            with self.subTest(val=val), self.assertRaises(ValueError):
                dataset.export_dataset(self.data, out, val)
            self.assertFalse(out.exists())

    def test_new_taxonomy_cannot_turn_old_reviews_into_partial_labels(self):
        self.capture("red", "a", [])
        with patch.object(dataset, "class_names", return_value=["stellar_jade_icon", "mission_marker"]):
            with self.assertRaisesRegex(ValueError, "class list changed"):
                dataset.inventory(self.data)


if __name__ == "__main__":
    unittest.main()
