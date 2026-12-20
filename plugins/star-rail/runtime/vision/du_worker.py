"""Read only pinned public NPZ parameters. No training data or checkpoints."""
import base64
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import sys


def send(payload):
    print(json.dumps(payload, allow_nan=False), file=sys.__stdout__, flush=True)


def main():
    _, run, sha, directory, family = sys.argv
    spec = json.loads(Path(__file__).with_name("packs.json").read_text(encoding="utf-8"))[family]
    if run != spec["run"] or sha != spec["sha256"]:
        raise ValueError("unexpected model")
    home = Path(directory).resolve(strict=True)
    folder = home / "pretrained" / "v0.3.0"
    path = folder / f"{family}-yolo11n.npz"
    if not path.exists():
        path = folder.parent / ("ui-pack-v1" if family == "ui" else "v0.2.0") / path.name
    if not path.resolve(strict=True).is_relative_to(home):
        raise ValueError("external weights")
    with path.open("rb") as stream:
        raw = stream.read(8 * 1024**2 + 1)
    if hashlib.sha256(raw).hexdigest() != sha:
        raise ValueError("invalid model")
    os.environ.update(YOLO_OFFLINE="true", YOLO_AUTOINSTALL="false", WANDB_MODE="disabled",
                      YOLO_CONFIG_DIR=str(home / "plugin_config"), MPLBACKEND="Agg")
    import numpy as np
    from PIL import Image
    import torch
    from ultralytics import YOLO, settings, __version__
    from ultralytics.nn.tasks import DetectionModel
    from ultralytics.utils import ROOT
    if __version__ != "8.4.225":
        raise ValueError("unexpected detector version")
    integrations = ("sync", "hub", "platform", "clearml", "comet", "dvc", "mlflow", "neptune",
                    "raytune", "tensorboard", "wandb")
    settings.update({k: False for k in integrations if k in settings})
    model = YOLO(str(ROOT / "cfg/models/11/yolo11n.yaml"), task="detect")
    names = spec["names"]
    net = DetectionModel(cfg=dict(model.model.yaml, nc=len(names)), verbose=False)
    net.load(model.model, verbose=False)
    with np.load(io.BytesIO(raw), allow_pickle=False) as tensors:
        net.load_state_dict({k: torch.from_numpy(tensors[k]) for k in tensors.files}, strict=True)
    net.names = dict(enumerate(names))
    net.args = model.model.args
    net.task = "detect"
    model.model = net.eval()
    if not torch.cuda.is_available():
        torch.set_num_threads(min(4, os.cpu_count() or 1))
    device = "0" if torch.cuda.is_available() else "cpu"
    if sys.platform == "darwin" and torch.backends.mps.is_available():
        device = "mps"

    def predict(image):
        result = model.predict(source=image.convert("RGB"), imgsz=spec["size"], device=device,
                               conf=.05, iou=.7, max_det=300, save=False, verbose=False, rect=False)[0]
        boxes = result.boxes.cpu()
        return [dict(kind=names[int(c)], score=round(s, 5), box=[round(x, 6) for x in b])
                for c, s, b in zip(boxes.cls.tolist(), boxes.conf.tolist(), boxes.xyxyn.tolist())][:24]

    try:
        predict(Image.new("RGB", (960, 540)))
    except (RuntimeError, NotImplementedError):
        if device == "cpu":
            raise
        device = "cpu"
        model.predictor = None
        model.model.cpu()
        predict(Image.new("RGB", (960, 540)))
    send(dict(ready=sha, family=family, device=device))
    while line := sys.stdin.buffer.readline(12_000_000):
        if not line.endswith(b"\n"):
            return
        try:
            raw = base64.b64decode(line.strip(), validate=True)
            with Image.open(io.BytesIO(raw)) as image:
                if image.format != "JPEG" or image.width * image.height > 16_000_000:
                    raise ValueError("invalid frame")
                send(dict(objects=predict(image)))
        except (OSError, ValueError, RuntimeError):
            send(dict(error="invalid-frame"))


if __name__ == "__main__":
    with contextlib.redirect_stdout(sys.stderr):
        main()
