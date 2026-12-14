"""Replay the local DU worker over a snapshot and compare operating points."""
from pathlib import Path
import argparse
import hashlib
import json
from du_dataset import NAMES
from train import offline_yolo
from evaluate import predict_boxes, load_split, review


def evaluate(run, additional, root):
    import torch
    from PIL import Image
    report = json.loads((run / "validation_report.json").read_text(encoding="utf-8"))
    weights = run / "weights/best.pt"
    if hashlib.sha256(weights.read_bytes()).hexdigest() != report["checkpoint_sha256"]:
        raise ValueError("unexpected weights")
    snapshot = Path(report["dataset"]).parent
    items, digest = load_split(snapshot, "val", len(NAMES))
    if digest != report["val_sha256"]:
        raise ValueError("snapshot changed")
    YOLO, _ = offline_yolo(run)
    model = YOLO(str(weights), task="detect")
    if list(model.names.values()) != NAMES:
        raise ValueError("unexpected vocabulary")
    extra = []
    if additional:
        known = {f["sha256"] for f in json.loads((snapshot / "manifest.json").read_text(encoding="utf-8"))["frames"]}
        for row in json.loads(additional.read_text(encoding="utf-8-sig")):
            file = (root / row["file"]).resolve(strict=True)
            if not file.is_relative_to(root.resolve()) or hashlib.sha256(file.read_bytes()).hexdigest() in known:
                raise ValueError("unexpected extra sample")
            extra.append(dict(path=file, id=row["file"], truth=[dict(xyxy=b[1:], **{"class": NAMES.index(b[0])})
                                                               for b in row["boxes"]]))
    for item in items + extra:
        with Image.open(item["path"]) as image:
            item["predictions"] = predict_boxes(model, image, imgsz=report["imgsz"],
                                                device="0" if torch.cuda.is_available() else "cpu", floor=.001)
    table = {}
    for threshold in [.025, .05, .1, .15, .2, .25, .3, .4, .45, .5, .6, .7]:
        rows, _ = review(items, NAMES, threshold)
        table[threshold] = rows
        print(threshold, [(r["tp"], r["fp"]) for r in rows])
    out = dict(sha256=report["checkpoint_sha256"], validation=table,
               extra=review(extra, NAMES, .05)[1] if extra else [])
    (run / "du_check.json").write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("run", type=Path)
    p.add_argument("--extra", type=Path)
    args = p.parse_args()
    evaluate(args.run, args.extra, Path.cwd())
