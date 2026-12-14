import importlib.util
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from PIL import Image, ImageDraw

import dataset
import screens


class ScreensTest(unittest.TestCase):
    def setUp(self):
        td = TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.home = Path(td.name)

    def add(self, shade, left, session="2000-01-01"):
        img = Image.new("RGB", (200, 100), (shade, shade, 20))
        ImageDraw.Draw(img).rectangle((left, 20, left + 50, 70), fill="#dbe1fe")
        path = self.home / "sample.png"
        img.save(path)
        return dataset.collect(self.home / "data", path, session)["id"]

    def test_sheets_skip_without_labels_and_correct_explicitly(self):
        self.add(100, 20)
        self.add(100, 120)
        batch = screens.prepare(self.home)
        self.assertEqual(batch["pending"], 2)
        with Image.open(batch["sheets"][0]) as page:
            self.assertEqual(page.format, "JPEG")
        self.assertEqual(screens.labels(self.home), {})
        queue = Path(batch["queue"])
        for invalid in ("t", "trt", "t?"):
            with self.assertRaises(ValueError):
                screens.submit(self.home, queue, invalid)
        self.assertEqual(screens.submit(self.home, queue, "t \n-")["labeled"], 1)
        with self.assertRaises(ValueError):
            screens.submit(self.home, queue, "r-")
        screens.submit(self.home, queue, "r-", True)
        self.assertEqual(screens.prepare(self.home)["pending"], 1)
        self.assertEqual(dataset.overview(self.home / "data")["pending"], 2)
        stale = json.loads(queue.read_text(encoding="utf-8"))
        stale["classes"]["t"] = "old"
        queue.write_text(json.dumps(stale), encoding="utf-8")
        with self.assertRaises(ValueError):
            screens.submit(self.home, queue, "rt")

    def test_exclude_same_picture_and_near_matches_across_date_boundaries(self):
        exact = self.add(80, 20)
        self.assertEqual(exact, self.add(80, 20, "2000-01-02-other"))
        near = self.add(60, 20)
        val = self.add(61, 20, "2000-01-02-weekly")
        independent = self.add(80, 120)
        data = self.home / "data"
        train, held, excluded = screens.partition(data, dataset.inventory(data), {"2000-01-02"})
        self.assertEqual([r["id"] for r in train], [independent])
        self.assertEqual([r["id"] for r in held], [val])
        self.assertEqual(set(excluded), {exact, near})

    @unittest.skipUnless(importlib.util.find_spec("numpy"), "offline classifier needs NumPy")
    def test_train_and_offline_suggestions_exclude_held_days(self):
        left = self.add(50, 20)
        right = self.add(50, 120)
        val_left = self.add(66, 20, "2000-01-02")
        self.add(66, 120, "2000-01-02-weekly")
        queue = Path(screens.prepare(self.home)["queue"])
        ids = json.loads(queue.read_text())["ids"]
        codes = "".join("t" if key in [left, val_left] else "r" for key in ids)
        self.assertIn(right, ids)
        screens.submit(self.home, queue, codes)
        result = screens.train(self.home, {"2000-01-02"})
        self.assertEqual((result["train"], result["validation"]), (2, 2))
        report = Path(result["report"])
        self.add(75, 20, "2000-01-02-extra")
        pending = self.add(74, 120, "2000-01-03")
        batch = screens.prepare(self.home, report=report)
        fresh = json.loads(Path(batch["queue"]).read_text())
        self.assertEqual(fresh["ids"], [pending])
        self.assertIn(pending, fresh["suggestions"])
        self.assertNotIn(pending, screens.labels(self.home))
        report.with_name("model.npz").write_bytes(b"invalid")
        with self.assertRaisesRegex(ValueError, "校验失败"):
            screens.prepare(self.home, report=report)
