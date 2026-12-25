from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import json
import unittest
import zipfile

from PIL import Image, PngImagePlugin

if __package__:
    from . import dataset, export_frames as send, import_frames as receive
else:
    import dataset
    import export_frames as send
    import import_frames as receive


class ExchangeTest(unittest.TestCase):
    def setUp(self):
        t = TemporaryDirectory()
        self.addCleanup(t.cleanup)
        root = Path(t.name)
        self.src, self.drive, self.home = root / "local", root / "transfer", root / "lab"
        self.src.mkdir()
        self.drive.mkdir()
        self.day = "2026-12-18-mac"
        self.data = self.home / "data"

    def create(self, name="daily-private-name.png", color="white", kind="daily"):
        path = self.src / name
        meta = PngImagePlugin.PngInfo()
        meta.add_text("Comment", "private-metadata")
        Image.new("RGB", (2560, 1296), color).save(path, pnginfo=meta)
        return {"path": name, "kind": kind, "sha256": send.sha(path.read_bytes())}

    def export(self, entries, day=None):
        return send.pack(self.src, self.drive, day or self.day, entries)

    def ingest(self, **kw):
        return receive.receive(self.drive, self.home, **kw)

    def test_mask_integrity_repeat_and_new_day(self):
        sample = self.create()
        result = self.export([sample, sample])
        self.assertEqual((result["added"], result["duplicates"]), (1, 1))
        self.assertEqual(self.export([sample])["batches"], [])
        archive = self.drive / result["batches"][0]
        self.assertNotIn(b"private", archive.read_bytes())
        with zipfile.ZipFile(archive) as z:
            payload = z.read(z.namelist()[1])
        with Image.open(BytesIO(payload)) as img:
            self.assertEqual(img.size, (1600, 810))
            self.assertEqual(img.getpixel((140, 790)), (0, 0, 0))
            self.assertEqual(img.getpixel((800, 790)), (255, 255, 255))
        self.assertEqual(self.ingest(check=True)["frames"], 1)
        self.assertFalse(self.home.exists())
        self.assertEqual(self.ingest()["new"], 1)
        row, = dataset.inventory(self.data)
        self.assertEqual(row["id"], send.sha(payload))
        self.assertIsNone(row["boxes"])
        self.assertEqual(row["sessions"], [self.day])
        dataset.annotate(self.data, row["id"], [])
        self.assertEqual(self.ingest()["previously_merged"], 1)
        self.export([sample], "2026-12-19-mac")
        merged = self.ingest()
        self.assertEqual((merged["new"], merged["duplicates"]), (0, 1))
        reviewed, = dataset.inventory(self.data)
        self.assertEqual((reviewed["version"], reviewed["boxes"]), (1, []))
        self.assertEqual(reviewed["sessions"], [self.day, "2026-12-19-mac"])

    def test_no_recursion_and_only_current_reviewed_pixels(self):
        first = self.create()
        second = self.create("next.png", "blue", "du")
        for bad in [dict(first, path="../next.png"), dict(first, kind="login"),
                    dict(first, path="login.png"), dict(first, path="二维码.png"),
                    dict(first, account="id"), dict(first, path=second["path"])]:
            with self.assertRaises(ValueError):
                self.export([bad])
        with self.assertRaises(ValueError):
            self.export([first], "2026-02-31-mac")
        with self.assertRaises(ValueError):
            send.pack(self.src, self.src, self.day, [first])
        self.assertEqual(self.export([first])["added"], 1)
        self.assertEqual(self.export([first, second])["added"], 1)
        self.assertEqual(self.ingest()["frames"], 2)

    def test_corruption_ignored_then_retry_and_no_partial_write(self):
        bundle = self.drive / self.export([self.create(), self.create("b.png", "red")])["batches"][0]
        raw = bundle.read_bytes()
        bundle.write_bytes(raw[:-1])
        (self.drive / "other.zip").write_bytes(b"other")
        (self.drive / "next.part").write_bytes(raw)
        self.assertEqual(len(self.ingest()["rejected"]), 1)
        self.assertFalse(self.home.exists())
        bundle.write_bytes(raw)
        real = dataset._store_jpeg
        def fail_second(*args):
            if args[0].execute("SELECT count(*) FROM samples").fetchone()[0]:
                raise OSError("test interruption")
            return real(*args)
        with patch.object(dataset, "_store_jpeg", fail_second), self.assertRaises(OSError):
            self.ingest()
        self.assertEqual(dataset.inventory(self.data), [])
        self.assertEqual(self.ingest()["new"], 2)
        self.assertEqual(self.ingest()["new"], 0)

    def test_refuse_foreign_zip_unmasked_and_metadata(self):
        self.create()
        plain = BytesIO()
        Image.new("RGB", (960, 540), "white").save(plain, "JPEG")
        payload = plain.getvalue()
        key = send.sha(payload)
        for name in ("../image.jpg", key + ".jpg"):
            buf = BytesIO()
            with zipfile.ZipFile(buf, "w") as z:
                z.writestr("manifest.json", json.dumps({"version": 1, "session": self.day,
                           "frames": [{"kind": "daily", "sha256": key}]}))
                z.writestr(name, payload)
            (self.drive / f"{self.day}-{send.sha(buf.getvalue())}.zip").write_bytes(buf.getvalue())
        with self.assertRaisesRegex(ValueError, "metadata"):
            raw = BytesIO()
            Image.new("RGB", (960, 540)).save(raw, "JPEG", exif=b"Exif\0\0private")
            receive.verify_jpeg(raw.getvalue())
        self.assertEqual(len(self.ingest()["rejected"]), 2)
        self.assertFalse(self.home.exists())
        self.assertFalse((self.drive.parent / "image.jpg").exists())

    def test_batches_have_fixed_limits_and_device_is_selected(self):
        a, b = self.create(), self.create("b.png", "green")
        with patch.object(send, "MAX_FILES", 1):
            self.assertEqual(len(self.export([a, b])["batches"]), 2)
        self.export([a], "2026-12-18-linux")
        self.assertEqual(self.ingest()["new"], 2)
        self.assertEqual(self.ingest(device="linux")["duplicates"], 1)
        with self.assertRaises(ValueError):
            self.ingest(session="2026-12-18-linux")
        self.assertEqual(self.ingest(check=True)["frames"], 2)
