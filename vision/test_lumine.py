"""Offline checks for the optional local worker. No CUDA, network, or game."""
import base64
import hashlib
import importlib.util
import io
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch


def load(name):
    path = Path(__file__).resolve().parents[1] / "native" / "lumine" / (name + ".py")
    spec = importlib.util.spec_from_file_location("ui_local_" + name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


worker = load("worker")
weights = load("weights")
idle = ((0, 0, 0), [])


class WorkerTest(unittest.TestCase):
    def test_only_one_contiguous_primitive(self):
        w = ((0, 0, 0), ["w"])
        key = ((0, 0, 0), ["f"])
        click = ((0, 0, 0), ["mouse_left"])
        look = ((-20, 0, 0), [])
        self.assertEqual(worker.limited_action([w]*3+[idle]*3), dict(kind="walk", key="W", ms=99))
        self.assertEqual(worker.limited_action([look]*6), dict(kind="look", dx=-120))
        self.assertEqual(worker.limited_action([idle]*6), dict(kind="wait"))
        for series in [[w]*7, [w]*5, [w, idle, w], [w, key], [w, click], [w, look],
                       [look, ((1, 0, 0), [])], [((0, 0, 1), [])], [((0, 1, 0), [])],
                       [((21, 0, 0), [])], [((1, 0, 0), ["d"])], [((0, 0, 0), ["a", "d"])]]:
            if len(series) < 5:
                series += [idle] * (6-len(series))
            with self.subTest(slices=series):
                self.assertEqual(worker.limited_action(series), dict(kind="decline"))

    def test_only_fixed_objectives_and_clipped_coordinates(self):
        base = dict(goal="align", jpeg="image")
        self.assertIn("23%", worker.objective(dict(base, target=[23, 46])))
        for extra in [dict(goal="insert"), dict(prompt="custom"), dict(target=[1, 0.5]),
                      dict(target=[False, 1]), dict(target=[-1, 5]), dict(target=[55, 120])]:
            with self.assertRaises(ValueError):
                worker.objective(dict(base, **extra))

    def test_canonical_jpeg_and_no_partial_game_crop(self):
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("Pillow is optional")
        for size, fmt, ok in [((1200, 620), "JPEG", True), ((960, 720), "JPEG", True),
                              ((1200, 620), "PNG", False), ((320, 180), "JPEG", False),
                              ((900, 1100), "JPEG", False)]:
            raw = io.BytesIO()
            Image.new("RGB", size).save(raw, fmt)
            if ok:
                with Image.open(io.BytesIO(base64.b64decode(worker.viewport(raw.getvalue())))) as frame:
                    self.assertEqual(frame.format, "JPEG")
                    self.assertEqual(frame.size, (1280, 720))
            else:
                with self.assertRaises(ValueError):
                    worker.viewport(raw.getvalue())

    def test_hash_and_size_checked_on_resume_and_offline(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            file = root / "local.safetensors"
            payload = b"example-local-only"
            sha = hashlib.sha256(payload).hexdigest()
            part = root / (file.name + ".part")
            part.write_bytes(payload[:4])
            with patch.object(weights.urllib.request, "urlopen") as request:
                result = request.return_value.__enter__.return_value
                result.geturl.return_value = "https://example.invalid/ignored"
                result.status = 206
                result.headers = {"Content-Range": f"bytes 4-{len(payload)-1}/{len(payload)}"}
                result.read.side_effect = [payload[4:], b""]
                weights.fetch(root, file.name, len(payload), sha)
                self.assertEqual(file.read_bytes(), payload)
                weights.fetch(root, file.name, len(payload), sha)
                self.assertEqual(request.call_count, 1)
                for size, digest in [(len(payload)-1, sha), (len(payload), "0"*64)]:
                    with self.assertRaises(ValueError):
                        weights.fetch(root, file.name, size, digest)
                self.assertEqual(request.call_count, 1)

    def test_disk_preflight_only_charges_remaining_bytes(self):
        with TemporaryDirectory() as tmp, patch.dict(weights.SPEC, {
            "files": {"a.bin": (8, "unused"), "b": (4, "unused")}
        }):
            root = Path(tmp)
            self.assertEqual(weights.remaining_bytes(root), 12)
            (root / "a.bin.part").write_bytes(b"abc")
            (root / "b").write_bytes(b"done")
            self.assertEqual(weights.remaining_bytes(root), 5)
            (root / "a.bin.part").write_bytes(b"12345678")
            self.assertEqual(weights.remaining_bytes(root), 0)
            (root / "a.bin.part").write_bytes(b"123456789")
            with self.assertRaisesRegex(ValueError, "partial"):
                weights.remaining_bytes(root)

    def test_incorrect_range_cannot_append(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            part = root / "test.part"
            part.write_bytes(b"ab")
            with patch.object(weights.urllib.request, "urlopen") as request:
                response = request.return_value.__enter__.return_value
                response.geturl.return_value = "https://example.invalid/ignored"
                response.status = 200
                with self.assertRaisesRegex(ValueError, "Resume"):
                    weights.fetch(root, "test", 3, "0"*64)
                self.assertEqual(part.read_bytes(), b"ab")


if __name__ == "__main__":
    unittest.main()
