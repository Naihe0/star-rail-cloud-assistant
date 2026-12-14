"""Exercise optional release installation without changing real profiles or connecting to GitHub."""
from contextlib import redirect_stdout
from io import BytesIO, StringIO
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import du_worker
import release_models as packs
import triage


class ReleaseModelTest(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.home = self.root / "vision-data"
        self.profile = self.root / ".local/profile.json"
        self.selection = self.root / ".local/du/model.json"
        self.profile.parent.mkdir()
        self.profile.write_text('{"duObjectAssist": false, "untouched": "草稿"}', encoding="utf-8")
        self.assets = {key: key.encode() for key in packs.MODELS}
        for key, data in self.assets.items():
            digest = hashlib.sha256(data).hexdigest()
            self.enterContext(patch.dict(packs.MODELS[key], sha256=digest))
        self.enterContext(redirect_stdout(StringIO()))

    def install(self):
        with patch.object(packs, "urlopen", side_effect=[BytesIO(self.assets[k]) for k in ("du", "jade")]) as fetch:
            packs.install(self.home, self.root)
            return fetch

    def test_fresh_install_uses_pinned_assets_and_reuses_them_offline(self):
        fetch = self.install()
        self.assertEqual([args.args[0] for args in fetch.call_args_list],
                         [f"{packs.BASE}/{k}-yolo11n.npz" for k in ("du", "jade")])
        self.assertEqual(json.loads(self.profile.read_text(encoding="utf-8")),
                         {"duObjectAssist": True, "untouched": "草稿"})
        self.assertEqual(json.loads(self.selection.read_text()),
                         {"run": packs.RUN, "sha256": packs.MODELS["du"]["sha256"]})
        self.assertRegex(packs.RUN, r"^[a-zA-Z0-9_-]{1,80}$")  # Node worker run-id contract
        self.install().assert_not_called()
        state, path, report = triage.checkpoint(self.home)
        self.assertEqual(state["val_sessions"], [])
        self.assertEqual(report["imgsz"], 768)
        self.assertEqual(path.read_bytes(), b"jade")

    def test_bad_second_download_does_not_enable_models(self):
        self.assets["jade"] = b"truncated"
        before = self.profile.read_bytes()
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.install()
        self.assertEqual(before, self.profile.read_bytes())
        self.assertFalse(self.selection.exists())
        self.assertFalse(packs.weights_path(self.home, "jade").exists())

    def test_existing_local_selection_and_training_state_win(self):
        self.selection.parent.mkdir()
        self.selection.write_bytes(b'{"run":"mine"}')
        before = self.profile.read_bytes()
        self.install()
        self.assertEqual(self.selection.read_bytes(), b'{"run":"mine"}')
        self.assertEqual(before, self.profile.read_bytes())
        (self.home / "last-completed.json").write_text('{"run_id":"missing-local-run"}')
        with self.assertRaises(FileNotFoundError):
            triage.checkpoint(self.home)

    def test_modified_weights_and_unpinned_selection_fail_closed(self):
        self.install()
        with self.assertRaisesRegex(ValueError, "unexpected release"):
            du_worker.load_detector(self.home, packs.RUN, "0" * 64)
        packs.weights_path(self.home, "du").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.install()
        packs.weights_path(self.home, "jade").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            triage.checkpoint(self.home)
