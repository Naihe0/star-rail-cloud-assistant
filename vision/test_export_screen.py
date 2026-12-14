import hashlib
import importlib.util
import json
from pathlib import Path
import struct
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import export_screen
import screens


@unittest.skipUnless(importlib.util.find_spec("numpy"), "offline classifier needs NumPy")
class ScreenExportTest(unittest.TestCase):
    def setUp(self):
        import numpy as np
        td = TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.folder = Path(td.name)
        self.report = self.folder / "report.json"
        self.npz = self.folder / "model.npz"
        self.out = self.folder / "private" / "screen.bin"
        self.refs = np.eye(2, 3312, dtype="<f4")
        self.weights = np.array([[.5, .75], [-.5, .25]], dtype="<f4")
        self.write_run()

    def write_run(self, **updates):
        import numpy as np
        arrays = dict(refs=self.refs, weights=self.weights, codes=["b", "h"])
        np.savez_compressed(self.npz, **{**arrays, **updates})
        self.run = {"sha256": hashlib.sha256(self.npz.read_bytes()).hexdigest(),
                    "stats": {"train": 2}, "classes": screens.CLASSES,
                    "train": [{"id": "private-id", "truth": c} for c in "bh"]}
        self.report.write_text(json.dumps(self.run), encoding="utf-8")

    def test_binary_layout_integrity_and_non_overwrite(self):
        result = export_screen.export_screen(self.report, self.out)
        data = self.out.read_bytes()
        self.assertEqual(result["modelId"], self.run["sha256"])
        self.assertNotIn(b"private-id", data)
        self.assertEqual(data[:16], struct.pack("<8sII", b"SRVIEW01", 2, 2))
        self.assertEqual(data[16:48].hex(), result["modelId"])
        self.assertEqual(data[48:80].hex(), "7f7df3fd05dc1cec4da6fafec5b72adf7cabd55d69b193d00132699d3cc6a0c2")
        self.assertEqual(data[80:100], b"bh" + bytes(18))
        self.assertEqual(data[100:-32], self.refs.tobytes() + self.weights.tobytes())
        self.assertEqual(hashlib.sha256(data[:-32]).digest(), data[-32:])
        with self.assertRaises(FileExistsError):
            export_screen.export_screen(self.report, self.out)
        with self.assertRaises(ValueError):
            export_screen.export_screen(self.report, self.npz, replace=True)
        with patch("os.replace", side_effect=OSError("simulated failure")), self.assertRaises(OSError):
            export_screen.export_screen(self.report, self.out, replace=True)
        self.assertEqual(self.out.read_bytes(), data)
        self.assertEqual(list(self.out.parent.iterdir()), [self.out])
        self.weights[0, 0] = 1.5
        self.write_run()
        export_screen.export_screen(self.report, self.out, replace=True)
        self.assertNotEqual(self.out.read_bytes(), data)

    def test_reject_tampered_report_and_checkpoint(self):
        for change in ({"classes": {"h": "unknown"}}, {"train": []}, {"stats": {"train": 50_000}}):
            self.report.write_text(json.dumps({**self.run, **change}), encoding="utf-8")
            with self.assertRaises(ValueError):
                export_screen.export_screen(self.report, self.out)
        self.write_run()
        self.npz.write_bytes(b"altered")
        with self.assertRaisesRegex(ValueError, "校验失败"):
            export_screen.export_screen(self.report, self.out)
        self.assertFalse(self.out.exists())

    def test_reject_unsafe_or_incompatible_arrays(self):
        import numpy as np
        for updates in ({"codes": ["b", "b"]}, {"codes": ["h", "b"]}, {"codes": ["b", "?"]},
                        {"refs": self.refs[:, :-1]}, {"refs": self.refs * 2},
                        {"refs": self.refs.astype(object)}, {"weights": self.weights.astype(float)},
                        {"weights": self.weights + np.nan}, {"weights": self.weights + np.inf},
                        {"extra": [1]}):
            with self.subTest(key=next(iter(updates))):
                self.write_run(**updates)
                with self.assertRaises(ValueError):
                    export_screen.export_screen(self.report, self.out)
                self.assertFalse(self.out.exists())
