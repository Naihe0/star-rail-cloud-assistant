from argparse import Namespace
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from PIL import Image

import dataset
import task


class TrainingLifecycle(unittest.TestCase):
    def test_local_seed_is_optional_and_private_receipts_are_collectible(self):
        session = "2001-02-03"
        with TemporaryDirectory() as tmp, patch.object(task, "ROOT", Path(tmp)):
            home = Path(tmp) / "training"
            receipts = Path(tmp) / ".local/receipts" / session
            receipts.mkdir(parents=True)
            image = receipts / "example.png"
            Image.new("RGB", (32, 32), "blue").save(image)
            self.assertEqual(task.seed(home)["status"], "no_local_seed")
            self.assertEqual(task.ingest(home, session)["new"], 1)
            entries = [{"image": image.relative_to(tmp).as_posix(), "session": session, "boxes": []}]
            annotations = Path(tmp) / ".local/vision/annotations.json"
            annotations.parent.mkdir()
            annotations.write_text(json.dumps(entries))
            seeded = task.seed(home)
            self.assertEqual((seeded["seed_entries"], seeded["pending"]), (1, 0))

    def test_review_gate_snapshot_and_retry(self):
        with TemporaryDirectory() as tmp:
            home = Path(tmp)
            data = home / "data"
            args = Namespace(home=home, val_session=None, min_new=2, force=False,
                             epochs=1, imgsz=128, batch=2, device="cpu", weights=None)
            def add(filename, color, session, boxes):
                file = home / filename
                Image.new("RGB", (60, 80), color).save(file)
                sample = dataset.collect(data, file, session)
                if boxes is not None:
                    dataset.annotate(data, sample["id"], boxes)
            box = [["stellar_jade_icon", 0.5, 0.5, 0.25, 0.25]]
            add("holdout.png", "yellow", "2001-02-03", box)
            self.assertEqual(task.fit(args)["status"], "waiting_for_two_positive_sessions")
            add("train.png", "blue", "2001-02-04", box)
            add("pending.png", "green", "2001-02-04", None)
            self.assertEqual(task.fit(args)["changed_train_images"], 1)
            add("negative.png", "black", "2001-02-04", [])
            with patch.object(task.subprocess, "run", side_effect=RuntimeError("failed")):
                with self.assertRaises(RuntimeError):
                    task.fit(args)
            self.assertFalse((home / "last-completed.json").exists())

            def finish(command, check):
                out = Path(command[command.index("--output") + 1])
                (out / "weights").mkdir(parents=True)
                (out / "weights/best.pt").write_bytes(b"test fixture")
                (out / "validation_report.json").write_text(json.dumps({"test": True}))
            with patch.object(task.subprocess, "run", side_effect=finish):
                self.assertEqual(task.fit(args)["status"], "trained")
                self.assertEqual(task.fit(args)["changed_train_images"], 0)
            args.val_session = ["2001-02-04"]
            with self.assertRaises(ValueError):
                task.fit(args)
