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

from du_dataset import NAMES
from task import DEFAULT_HOME, ROOT
from train import offline_yolo

VERSION = "v0.2.0"
RUN = "release-" + VERSION.replace(".", "-")
BASE = f"https://github.com/Naihe0/star-rail-cloud-assistant/releases/download/{VERSION}"
MAX_SIZE = 8 * 1024 * 1024
# The trusted checkout pins both transport and inference. Never load a remote .pt.
MODELS = {
    "du": {"names": NAMES, "size": 832, "threshold": .20,
           "sha256": "23265645c6fec991f7b4230122501d90f5b2c2045b1bf4d8dae9a0483d9d5f06"},
    "jade": {"names": ["stellar_jade_icon"], "size": 768, "threshold": .25,
             "sha256": "86afd2464574714825a7e23efbff793d9da5f74a774138cc2037d42b870053c6"},
}


def filename(kind):
    return f"{kind}-yolo11n.npz"


def weights_path(home, kind):
    return home / "pretrained" / VERSION / filename(kind)


def verify(raw, kind):
    if len(raw) > MAX_SIZE or hashlib.sha256(raw).hexdigest() != MODELS[kind]["sha256"]:
        raise ValueError(f"{kind}: release SHA-256 mismatch")
    return raw


def load_public(path, kind, config_dir):
    import numpy as np
    import torch
    raw = verify(path.read_bytes(), kind)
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
    report = json.loads((run / "validation_report.json").read_text(encoding="utf-8"))
    path = run / "weights/best.pt"
    if (hashlib.sha256(path.read_bytes()).hexdigest() != report["checkpoint_sha256"]
            or report["imgsz"] != MODELS[kind]["size"]):
        raise ValueError("unverified source checkpoint")
    out.mkdir(parents=True, exist_ok=True)
    yolo, _ = offline_yolo(out)
    model = yolo(str(path), task="detect")
    if model.task != "detect" or list(model.names.values()) != MODELS[kind]["names"]:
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


def install(home, root):
    profile = root / ".local/profile.json"
    settings = json.loads(profile.read_text(encoding="utf-8-sig"))
    if not isinstance(settings, dict):
        raise ValueError("invalid profile")
    for kind in MODELS:
        path = weights_path(home, kind)
        if path.exists():
            verify(path.read_bytes(), kind)
        else:
            with urlopen(f"{BASE}/{filename(kind)}", timeout=60) as response:
                data = verify(response.read(MAX_SIZE + 1), kind)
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


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    setup = commands.add_parser("install")
    setup.add_argument("--home", type=Path, default=DEFAULT_HOME)
    build = commands.add_parser("export", help="export a trusted local run for verification")
    build.add_argument("kind", choices=MODELS)
    build.add_argument("run", type=Path)
    build.add_argument("out", type=Path)
    args = parser.parse_args()
    if args.action == "install":
        install(args.home.resolve(), ROOT)
    else:
        export(args.run.resolve(strict=True), args.kind, args.out.resolve())
