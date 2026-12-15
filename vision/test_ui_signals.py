"""Synthetic tests for the private UI dataset, review boundary and pinning."""
import hashlib
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

if __package__:
    from . import ui_signals as ui
else:
    import ui_signals as ui

try:
    import numpy
    import yaml
    from PIL import Image, ImageDraw
except ImportError:
    ready = False
else:
    ready = True


def sample(name, group):
    boxes = [[kind, .12, .17, .43, .35] for kind in ui.SIGNAL_NAMES]
    boxes[1][1], boxes[1][3] = .55, .87
    return dict(file=name + ".jpg", group=group, boxes=boxes)


class PointerTest(unittest.TestCase):
    def test_only_explicit_new_pointers_to_verified_local_weights(self):
        with TemporaryDirectory() as tmp:
            home = Path(tmp)
            run = home / "ui-lab" / "local-ui" / "run"
            run.mkdir(parents=True)
            weights = run / "best.pt"
            weights.write_bytes(b"not a checkpoint")
            digest = hashlib.sha256(weights.read_bytes()).hexdigest()
            info = dict(checkpoint=weights.name, checkpoint_sha256=digest,
                        classes=[{"class": name} for name in ui.SIGNAL_NAMES],
                        evaluation_only=False, imgsz=896, operating_confidence=.35)
            report = run / "validation_report.json"
            ui.write_json(report, info)
            output = home / "local" / "model.json"
            self.assertEqual(ui.pin(run, output, home), dict(run="local-ui", sha256=digest))
            with self.assertRaises(FileExistsError):
                ui.pin(run, output, home)
            with self.assertRaises(ValueError):
                ui.pin(run, output, home / "ui-lab")
            report.write_text(json.dumps(dict(info, imgsz=1216)))
            with self.assertRaises(ValueError):
                ui.pin(run, output, home)
            report.write_text(json.dumps(info))
            weights.write_bytes(b"changed")
            with self.assertRaises(ValueError):
                ui.pin(run, home / "second.json", home)

    def test_neither_unreviewed_detections_nor_unaudited_negatives_become_labels(self):
        for boxes in [[], sample("x", "one")["boxes"]]:
            for extra in [dict(reviewed=False), dict(reviewed=1), dict(source_sha256="0"*64)]:
                with self.assertRaises(ValueError):
                    ui.validate_rows([dict(file="x.jpg", group="one", boxes=boxes, **extra)],
                                     names=ui.SIGNAL_NAMES)

    def test_session_is_checked_in_addition_to_hash(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            ui.write_json(root / "manifest.json", dict(frames=[dict(group="train"), dict(group="val")]))
            for group in ["train", "val"]:
                with self.assertRaises(ValueError):
                    ui.check_groups({"dataset": root / "data.yaml"}, [sample("new", group)])
            ui.check_groups({"dataset": root / "data.yaml"}, [sample("new", "test")])


@unittest.skipUnless(ready, "optional local vision packages required")
class DraftTest(unittest.TestCase):
    def test_only_identical_frames_and_settings_reuse_proposals(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw = b"same image"
            calls = []

            def infer(image):
                calls.append(image)
                return []

            def cache(model="a", size=896, device="cpu"):
                return ui.ProposalCache(root, model, size, device)

            initial = cache()
            initial.predict(raw, 1, infer)
            self.assertEqual(cache().predict(raw, 2, infer), [])
            self.assertEqual(calls, [1])
            initial.predict(b"new image", 3, infer)
            cache("b").predict(raw, 4, infer)
            cache(size=640).predict(raw, 5, infer)
            cache(device="0").predict(raw, 6, infer)
            path = initial.folder / (hashlib.sha256(raw).hexdigest() + ".json")
            original = ui.read_json(path)
            path.write_text("{broken")
            initial.predict(raw, 7, infer)
            for i, delta in enumerate([{"image": "wrong"}, {"model": "mismatch"},
                                       {"boxes": [{"class": 25, "xyxy": [0, 0, 1, 1], "score": 1}]},
                                       {"boxes": [{"class": 4, "xyxy": [0, 0, 2, 1], "score": 1}]}], 8):
                path.write_text(json.dumps(dict(original, **delta)))
                initial.predict(raw, i, infer)
            self.assertEqual(calls, [1, 3, 4, 5, 6, 7, 8, 9, 10, 11])
            self.assertEqual(ui.read_json(path), original)

    def test_fully_cached_draft_checks_weights_but_never_loads_the_model(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            session = "2026-01-01-mock"
            index = sqlite3.connect(root / "index.sqlite")
            index.execute("create table sightings(id text, session text)")
            path = root / "samples" / ("a"*64) / "image.jpg"
            path.parent.mkdir(parents=True)
            Image.new("RGB", (896, 504), (12, 24, 48)).save(path, "JPEG")
            index.execute("insert into sightings values(?,?)", ("a"*64, session))
            index.commit()
            index.close()
            info = dict(imgsz=896, checkpoint_sha256="b"*64)
            with patch.object(ui, "check_run", return_value=(info, None)) as check, \
                    patch.object(ui, "detector", return_value=lambda image: []) as load:
                for i in range(2):
                    target = root / ("batch-" + str(i))
                    stats = ui.suggest_session(root, session, target, "cpu", 4,
                                               run=root, cache=root / "cache")
                    self.assertEqual(stats["cached"], i)
                    self.assertEqual(stats["inferred"], 1-i)
                    self.assertFalse(ui.read_json(target / "review.json")[0]["reviewed"])
                self.assertEqual(check.call_count, 2)
                self.assertEqual(load.call_count, 1)
            bad = root / "bad.npz"
            bad.write_bytes(b"wrong")
            with self.assertRaisesRegex(ValueError, "mismatch"):
                ui.suggest_session(root, session, root / "refused", "cpu", 4,
                                   pack=bad, cache=root / "cache")

    def test_triage_shows_all_frames_and_pins_images_before_review(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            index = sqlite3.connect(root / "index.sqlite")
            session = "2026-01-01-mock"
            index.execute("create table sightings(id text, session text)")
            for i in range(3):
                sid = str(i) * 64
                path = root / "samples" / sid / "image.jpg"
                path.parent.mkdir(parents=True)
                Image.new("RGB", (896, 504), (i*100, 10, 5)).save(path, "JPEG")
                index.execute("insert into sightings values(?,?)", (sid, session if i < 2 else "other"))
            index.commit()
            index.close()
            boxes = [dict(xyxy=[.31, .14, .33, .18], score=.17, **{"class": 4})]
            out = root / "draft"
            out.mkdir()
            report = ui.draft(root, session, out, lambda im: boxes if im.getpixel((1, 1))[0] > 50 else [], 4)
            self.assertEqual(report, dict(images=2, boxes=1, reviewed=0))
            self.assertTrue((out / "preview-001.jpg").is_file())
            file = out / "review.json"
            rows = ui.read_json(file)
            self.assertFalse(any(row["reviewed"] for row in rows))
            self.assertEqual(rows[1]["boxes"][0][0], "objective_marker")
            self.assertEqual(rows[0]["boxes"], [])
            with self.assertRaisesRegex(ValueError, "人工"):
                ui.build([file], root, root / "no", {session})
            for row in rows:
                row["reviewed"] = True
            rows[1]["review_classes"] = ["objective_marker"]
            file.write_text(json.dumps(rows))
            with self.assertRaisesRegex(ValueError, "部分标注"):
                ui.build([file], root, root / "partial", {session})
            del rows[1]["review_classes"]
            file.write_text(json.dumps(rows))
            (root / rows[1]["file"]).write_bytes(b"changed after review")
            with self.assertRaisesRegex(ValueError, "变化"):
                ui.build([file], root, root / "changed", {session})

    def test_augmented_parents_are_exclusively_training_hashes(self):
        if __package__:
            from .ui_augment import augment
        else:
            from ui_augment import augment
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            train = sample("a", "group1")
            fields = sample("b", "group1")
            fields["boxes"] = [["mission_tracker", .05, .2, .23, .28]]
            rows = [train, fields, sample("c", "group2")]
            for i, row in enumerate(rows):
                frame = Image.new("RGB", (896, 504), (20, 35+i*72, 65))
                ImageDraw.Draw(frame).rectangle((132, 84, 358, 179), fill=(250, 180, 40))
                frame.save(root / row["file"], "JPEG")
            file = root / "in.json"
            ui.write_json(file, rows)
            src, dst = root / "src", root / "dst"
            ui.build([file], root, src, {"group2"})
            augment(src, dst, markers=1, dialogs=1, seed=82)
            source = ui.read_json(src / "manifest.json")["frames"]
            result = ui.read_json(dst / "manifest.json")["frames"]
            ids = {r["sha256"] for r in source if r["split"] == "train"}
            self.assertEqual(len(result), len(source)+2)
            self.assertEqual([r["sha256"] for r in result if r["split"] == "val"],
                             [r["sha256"] for r in source if r["split"] == "val"])
            for row in result[-2:]:
                self.assertEqual(row["split"], "train")
                self.assertTrue(set(row["derivedFrom"]) <= ids)
            path = next((src / "images" / "train").glob("*.jpg"))
            path.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "变化"):
                augment(src, root / "fail", 1, 1)


if __name__ == "__main__":
    unittest.main()
