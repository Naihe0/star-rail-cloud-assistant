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
        self.ui = self.root / ".local/ui/model.json"
        self.profile.parent.mkdir()
        self.profile.write_text('{"duObjectAssist": false, "untouched": "草稿"}', encoding="utf-8")
        self.assets = {key: key.encode() for key in packs.MODELS}
        for key, data in self.assets.items():
            digest = hashlib.sha256(data).hexdigest()
            self.enterContext(patch.dict(packs.MODELS[key], sha256=digest))
        self.enterContext(redirect_stdout(StringIO()))

    def install(self):
        def download(url, timeout):
            self.assertEqual(timeout, 60)
            kind = url.split("/")[-1].split("-")[0]
            self.assertEqual(url, packs.BASE + "/" + packs.filename(kind))
            return BytesIO(self.assets[kind])

        with patch.object(packs, "urlopen", side_effect=download) as fetch:
            packs.install(self.home, self.root)
            return fetch

    def test_fresh_install_uses_pinned_assets_and_reuses_them_offline(self):
        fetch = self.install()
        self.assertEqual([args.args[0] for args in fetch.call_args_list],
                         [f"{packs.BASE}/{k}-yolo11n.npz" for k in ("du", "jade", "ui")])
        self.assertEqual(json.loads(self.profile.read_text(encoding="utf-8")),
                         {"duObjectAssist": True, "untouched": "草稿"})
        self.assertEqual(json.loads(self.selection.read_text()),
                         {"run": packs.RUN, "sha256": packs.MODELS["du"]["sha256"]})
        self.assertEqual(json.loads(self.ui.read_text()),
                         {"run": packs.UI_RUN, "sha256": packs.UI_PACK["sha256"]})
        self.assertEqual(packs.installed_path(self.home, "ui").read_bytes(), b"ui")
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
        self.assertFalse(self.ui.exists())
        self.assertFalse(packs.weights_path(self.home, "jade").exists())

    def test_bad_ui_download_changes_no_selection_or_profile(self):
        self.assets["ui"] = b"wrong"
        before = self.profile.read_bytes()
        with self.assertRaisesRegex(ValueError, "ui: release SHA-256"):
            self.install()
        self.assertEqual(before, self.profile.read_bytes())
        self.assertFalse(self.selection.exists())
        self.assertFalse(self.ui.exists())
        self.assertFalse(packs.weights_path(self.home, "ui").exists())

    def test_upgrade_from_v020_reuses_verified_files_and_preserves_existing_switches(self):
        self.selection.parent.mkdir()
        self.selection.write_text(json.dumps(dict(run=packs.LEGACY_RUN, sha256=packs.MODELS["du"]["sha256"])))
        self.profile.write_text('{"duObjectAssist":false,"uiObjectAssist":false}')
        before = self.profile.read_bytes(), self.selection.read_bytes()
        for kind in ("du", "jade"):
            old = self.home / "pretrained" / "v0.2.0" / packs.filename(kind)
            old.parent.mkdir(exist_ok=True, parents=True)
            old.write_bytes(self.assets[kind])
            self.assertEqual(packs.installed_path(self.home, kind), old)
        self.assertEqual(triage.checkpoint(self.home)[1].read_bytes(), b"jade")
        with patch.object(packs, "load_public", return_value="verified") as load:
            found, _ = du_worker.load_detector(self.home, "release-v0-2-0", packs.MODELS["du"]["sha256"])
            self.assertEqual(found, "verified")
            self.assertEqual(load.call_args.args[0], packs.installed_path(self.home, "du"))
        self.install().assert_called_once_with(packs.BASE + "/ui-yolo11n.npz", timeout=60)
        self.assertEqual(before, (self.profile.read_bytes(), self.selection.read_bytes()))
        for kind in packs.MODELS:
            self.assertEqual(packs.weights_path(self.home, kind).read_bytes(), self.assets[kind])
        packs.weights_path(self.home, "du").write_bytes(b"bad")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.install()

    def test_offline_ui_pointer_from_previous_build_reuses_verified_parameter_pack(self):
        old = self.home / "pretrained" / packs.UI_RUN / packs.filename("ui")
        old.parent.mkdir(parents=True)
        old.write_bytes(b"ui")
        self.assertEqual(packs.installed_path(self.home, "ui"), old)
        self.ui.parent.mkdir()
        self.ui.write_text(json.dumps(dict(run=packs.UI_RUN, sha256=packs.UI_PACK["sha256"])))
        previous = self.ui.read_bytes()
        self.assertEqual(self.install().call_count, 2)
        self.assertEqual(self.ui.read_bytes(), previous)
        self.assertEqual(packs.weights_path(self.home, "ui").read_bytes(), b"ui")

    def test_existing_local_selection_and_training_state_win(self):
        self.selection.parent.mkdir()
        self.selection.write_bytes(b'{"run":"mine"}')
        self.ui.parent.mkdir()
        self.ui.write_bytes(b'{"run":"my-ui"}')
        before = self.profile.read_bytes()
        self.install()
        self.assertEqual(self.selection.read_bytes(), b'{"run":"mine"}')
        self.assertEqual(self.ui.read_bytes(), b'{"run":"my-ui"}')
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

    def test_only_the_verified_offline_pack_can_create_a_new_ui_selection(self):
        before = self.profile.read_bytes()
        src = self.root / "test-ui.npz"
        out = self.root / ".local/ui/test.json"
        src.write_bytes(b"mock-local-arrays")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            packs.import_ui(src, self.home, out)
        self.assertFalse(out.exists())
        digest = hashlib.sha256(src.read_bytes()).hexdigest()
        with patch.dict(packs.UI_PACK, sha256=digest), patch.object(packs, "urlopen") as fetch:
            packs.import_ui(src, self.home, out)
            self.assertEqual(json.loads(out.read_text()), {"run": packs.UI_RUN, "sha256": digest})
            with self.assertRaises(FileExistsError):
                packs.import_ui(src, self.home, out)
            packs.weights_path(self.home, "ui").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                packs.import_ui(src, self.home, out.with_name("second.json"))
            fetch.assert_not_called()
        self.assertEqual(self.profile.read_bytes(), before)
        self.assertIs(packs.MODELS["ui"], packs.UI_PACK)
