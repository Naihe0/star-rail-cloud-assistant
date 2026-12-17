"""Build or install the optional AGPL-3.0 YOLO11n parameter packs. No browser access."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
from urllib.request import urlopen
from uuid import uuid4

if __package__:
    from .du_dataset import NAMES
    from .task import DEFAULT_HOME, ROOT
    from .train import offline_yolo
    from .ui_review import SIGNAL_NAMES, check_run
else:
    from du_dataset import NAMES
    from task import DEFAULT_HOME, ROOT
    from train import offline_yolo
    from ui_review import SIGNAL_NAMES, check_run

# Unchanged tensors retain their cache directory and run IDs across code releases.
RELEASE_TAG = "v0.4.0"
VERSION = "v0.3.0"
RUN = "release-" + VERSION.replace(".", "-")
LEGACY_VERSION = "v0.2.0"
LEGACY_RUN = "release-" + LEGACY_VERSION.replace(".", "-")
BASE = f"https://github.com/Naihe0/star-rail-cloud-assistant/releases/download/{RELEASE_TAG}"
MAX_SIZE = 8 * 1024 * 1024
# Keep the original offline UI pointer compatible with the identical release pack.
UI_SIZE = 896
UI_RUN = "ui-pack-v1"
UI_PACK = {"names": SIGNAL_NAMES, "size": UI_SIZE,
           "sha256": "8deeb0b4f7c87b6aa82744dea36cb361bd0086da2c3be9ccd56e7242b52e3d1b",
           "source": "5c32d0abd899fb7e07405ed5b485c1775c314da0c498797d6d9fe56900248bb7"}
# The trusted checkout pins both transport and inference. Never load a remote .pt.
MODELS = {
    "du": {"names": NAMES, "size": 832, "threshold": .20,
           "sha256": "23265645c6fec991f7b4230122501d90f5b2c2045b1bf4d8dae9a0483d9d5f06"},
    "jade": {"names": ["stellar_jade_icon"], "size": 768, "threshold": .25,
             "sha256": "86afd2464574714825a7e23efbff793d9da5f74a774138cc2037d42b870053c6"},
    "ui": UI_PACK,
}


def filename(kind):
    return f"{kind}-yolo11n.npz"


def weights_path(home, kind):
    return home / "pretrained" / VERSION / filename(kind)


def installed_path(home, kind):
    """Allow an existing installation to keep working before the next update."""
    current = weights_path(home, kind)
    if current.exists():
        return current
    legacy = home / "pretrained" / (UI_RUN if kind == "ui" else LEGACY_VERSION) / filename(kind)
    return legacy if legacy.is_file() else current


def verify(raw, kind):
    spec = MODELS[kind]
    if len(raw) > MAX_SIZE or hashlib.sha256(raw).hexdigest() != spec["sha256"]:
        raise ValueError(f"{kind}: release SHA-256 mismatch")
    return raw


def load_public(path, kind, config_dir):
    import numpy as np
    import torch
    with path.open("rb") as stream:
        raw = verify(stream.read(MAX_SIZE + 1), kind)
    yolo, _ = offline_yolo(config_dir)
    from ultralytics.nn.tasks import DetectionModel
    from ultralytics.utils import ROOT as ULTRA_ROOT

    names = MODELS[kind]["names"]
    model = yolo(str(ULTRA_ROOT / "cfg/models/11/yolo11n.yaml"), task="detect")
    cfg = dict(model.model.yaml, nc=len(names))
    network = DetectionModel(cfg=cfg, verbose=False)
    # Fine-tuning retains the original 80-class head's inner channel width.
    # Reproduce that shape with the pinned library, then replace every tensor.
    network.load(model.model, verbose=False)
    with np.load(io.BytesIO(raw), allow_pickle=False) as tensors:
        state = {key: torch.from_numpy(tensors[key]) for key in tensors.files}
    network.load_state_dict(state, strict=True)
    network.names = dict(enumerate(names))
    network.args = model.model.args
    network.task = "detect"
    model.model = network.eval()
    return model


def export(run, kind, out):
    """Read only a trusted local training run. Publish no checkpoint metadata."""
    import numpy as np
    if kind == "ui":
        names, size = SIGNAL_NAMES, UI_SIZE
        report, path = check_run(run, names=names)
    else:
        names, size = MODELS[kind]["names"], MODELS[kind]["size"]
        report = json.loads((run / "validation_report.json").read_text(encoding="utf-8"))
        path = run / "weights/best.pt"
    if (hashlib.sha256(path.read_bytes()).hexdigest() != report["checkpoint_sha256"]
            or report["imgsz"] != size):
        raise ValueError("unverified source checkpoint")
    out.mkdir(parents=True, exist_ok=True)
    yolo, _ = offline_yolo(out)
    model = yolo(str(path), task="detect")
    if model.task != "detect" or list(model.names.values()) != names:
        raise ValueError("unexpected model type or vocabulary")
    arrays = {}
    for key, value in model.model.cpu().half().state_dict().items():
        array = value.numpy()
        if (not re.fullmatch(r"model[.][A-Za-z0-9_.]+", key)
                or array.dtype not in (np.float16, np.int64) or not np.isfinite(array).all()):
            raise ValueError("unexpected parameter")
        arrays[key] = array
    target = out / filename(kind)
    with target.open("xb") as stream:
        np.savez(stream, **arrays)
    print(target.name, hashlib.sha256(target.read_bytes()).hexdigest())


def write_atomic(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{uuid4().hex}.tmp")
    try:
        tmp.write_bytes(data)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def import_ui(source, home, out):
    """Offline only. No downloader, profile changes or existing selection replacement."""
    with source.open("rb") as stream:
        raw = verify(stream.read(MAX_SIZE + 1), "ui")
    path = weights_path(home, "ui")
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        with path.open("rb") as stream:
            verify(stream.read(MAX_SIZE + 1), "ui")
    else:
        with path.open("xb") as stream:
            stream.write(raw)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("x", encoding="utf-8") as stream:
        json.dump(dict(run=UI_RUN, sha256=UI_PACK["sha256"]), stream, indent=2)


def install(home, root):
    profile = root / ".local/profile.json"
    settings = json.loads(profile.read_text(encoding="utf-8-sig"))
    if not isinstance(settings, dict):
        raise ValueError("invalid profile")
    for kind in MODELS:
        source = installed_path(home, kind)
        if source.exists():
            with source.open("rb") as stream:
                data = verify(stream.read(MAX_SIZE + 1), kind)
        else:
            with urlopen(f"{BASE}/{filename(kind)}", timeout=60) as response:
                data = verify(response.read(MAX_SIZE + 1), kind)
        path = weights_path(home, kind)
        if source != path or not path.exists():
            write_atomic(path, data)
        print(f"Verified {path.name}")
    # Preserve an existing model selection, its switch and all unrelated settings.
    config = root / ".local/du/model.json"
    if not config.exists():
        selection = {"run": RUN, "sha256": MODELS["du"]["sha256"]}
        write_atomic(config, (json.dumps(selection, indent=2) + "\n").encode())
        settings["duObjectAssist"] = True
        write_atomic(profile, (json.dumps(settings, ensure_ascii=False, indent=2) + "\n").encode())
        print("DU assistance enabled for new sessions.")
    else:
        print("Existing DU selection and switch preserved.")
    ui = root / ".local/ui/model.json"
    if not ui.exists():
        selection = {"run": UI_RUN, "sha256": UI_PACK["sha256"]}
        write_atomic(ui, (json.dumps(selection, indent=2) + "\n").encode())
        print("UI detector installed. Enable uiObjectAssist in the desired session or profile.")
    else:
        print("Existing UI selection and switch preserved.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    setup = commands.add_parser("install")
    setup.add_argument("--home", type=Path, default=DEFAULT_HOME)
    portable = commands.add_parser("import-ui", help="verify a pinned, local UI parameter pack")
    portable.add_argument("file", type=Path)
    portable.add_argument("--home", type=Path, default=DEFAULT_HOME)
    portable.add_argument("--out", required=True, type=Path)
    build = commands.add_parser("export", help="export a trusted local run for verification")
    build.add_argument("kind", choices=MODELS)
    build.add_argument("run", type=Path)
    build.add_argument("out", type=Path)
    args = parser.parse_args()
    if args.action == "install":
        install(args.home.resolve(), ROOT)
    elif args.action == "import-ui":
        import_ui(args.file, args.home.resolve(), args.out)
    else:
        export(args.run.resolve(strict=True), args.kind, args.out.resolve())
