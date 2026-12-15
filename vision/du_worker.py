"""One pinned DU or interface detector per pipe. No access to the game or input."""
import base64
import contextlib
import hashlib
import io
import json
from pathlib import Path
import sys
from du_dataset import NAMES
from train import offline_yolo
from evaluate import predict_boxes
import release_models


def send(result):
    print(json.dumps(result, allow_nan=False), file=sys.__stdout__, flush=True)


def load_detector(home, name, sha256):
    if name in (release_models.RUN, release_models.LEGACY_RUN):
        spec = release_models.MODELS["du"]
        if sha256 != spec["sha256"]:
            raise ValueError("unexpected release model")
        path = release_models.installed_path(home, "du")
        return release_models.load_public(path, "du", path.parent), spec["size"]
    run = (home / "du" / name / "run").resolve(strict=True)
    if not run.is_relative_to(home / "du"):
        raise ValueError("unknown run")
    report = json.loads((run / "validation_report.json").read_text(encoding="utf-8"))
    path = (run / "weights/best.pt").resolve(strict=True)
    if (not path.is_relative_to(run) or report["checkpoint_sha256"] != sha256
            or hashlib.sha256(path.read_bytes()).hexdigest() != sha256
            or [v["class"] for v in report["classes"]] != NAMES
            or report["imgsz"] not in range(320, 1025, 32)):
        raise ValueError("unverified DU model")
    YOLO, _ = offline_yolo(run)
    return YOLO(str(path), task="detect"), report["imgsz"]


def main():
    from PIL import Image
    import torch
    home = Path(sys.argv[3]).resolve(strict=True)
    family = sys.argv[4] if len(sys.argv) > 4 else "du"
    if family == "du":
        names = NAMES
        model, size = load_detector(home, sys.argv[1], sys.argv[2])
    elif family == "ui" and sys.argv[1] == release_models.UI_RUN:
        spec = release_models.UI_PACK
        if sys.argv[2] != spec["sha256"]:
            raise ValueError("unexpected UI pack")
        path = release_models.installed_path(home, "ui")
        names, size = spec["names"], spec["size"]
        model = release_models.load_public(path, "ui", path.parent)
    elif family == "ui":
        from ui_review import SIGNAL_NAMES as names, check_run
        run = (home / "ui-lab" / sys.argv[1] / "run").resolve(strict=True)
        if not run.is_relative_to(home / "ui-lab"):
            raise ValueError("unknown UI run")
        report, path = check_run(run, names=names)
        size = report["imgsz"]
        if report["checkpoint_sha256"] != sys.argv[2] or size not in range(320, 1025, 32):
            raise ValueError("unverified UI model")
        YOLO, _ = offline_yolo(run)
        model = YOLO(str(path), task="detect")
    else:
        raise ValueError("unknown model family")
    if model.task != "detect" or [model.names[i] for i in range(len(model.names))] != names:
        raise ValueError("unexpected model")
    device = "0" if torch.cuda.is_available() else "cpu"

    def predict(im):
        boxes = predict_boxes(model, im, imgsz=size, device=device, floor=.05)
        return [dict(kind=names[b["class"]], score=round(b["score"], 5),
                     box=[round(x, 6) for x in b["xyxy"]]) for b in boxes[:24]]

    predict(Image.new("RGB", (960, 540)))
    send({"ready": sys.argv[2], "device": device, "family": family})
    while line := sys.stdin.buffer.readline(12_000_000):
        if not line.endswith(b"\n"):
            return
        try:
            data = base64.b64decode(line.strip(), validate=True)
            with Image.open(io.BytesIO(data)) as im:
                if im.format != "JPEG" or im.width * im.height > 16_000_000:
                    raise ValueError("invalid frame")
                send({"objects": predict(im)})
        except (OSError, ValueError, RuntimeError):
            send({"error": "invalid-frame"})


if __name__ == "__main__":
    with contextlib.redirect_stdout(sys.stderr):
        main()
