"""Offline screen classification. Review labels are independent of YOLO boxes."""
import argparse
from collections import Counter
from datetime import datetime
import hashlib
import io
import json
from pathlib import Path
import re
import time
from uuid import uuid4

from PIL import Image, ImageDraw

import dataset
from task import DEFAULT_HOME, session_id


CLASSES = {
    "t": "training", "r": "itemsObtained", "u": "supply", "p": "assignments",
    "a": "activityGuide", "g": "survivalIndex", "w": "weeklyRewards",
    "z": "planarSetup", "f": "stageSetup", "l": "party", "v": "challengeResult",
    "h": "field", "m": "map", "d": "dialogue", "q": "missions", "b": "battle",
    "c": "preparation", "s": "strategy", "x": "other",
}


def save_json(path, value):
    tmp = path.with_name(uuid4().hex + ".tmp")
    try:
        tmp.write_text(json.dumps(value, indent=2, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def annotation_path(home):
    return home / "screens/labels.json"


def labels(home):
    path = annotation_path(home)
    if not path.exists():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    if data["classes"] != CLASSES:
        raise ValueError("分类标注的类别表已变化。")
    return data["labels"]


def submit(home, queue, codes, replace=False):
    batch = json.loads(queue.read_text(encoding="utf-8-sig"))
    if batch.get("classes") != CLASSES:
        raise ValueError("审核队列的类别表已变化，请重新生成。")
    ids = batch["ids"]
    codes = "".join(codes.split())
    if len(ids) != len(codes) or len(set(ids)) != len(ids) or not set(codes) <= set(CLASSES) | {"-"}:
        raise ValueError("每张图按顺序填一个类别字符，跳过用 -。请核对数量和类别。")
    current = labels(home)
    valid = {r["id"] for r in dataset.inventory(home / "data")}
    if not set(ids) <= valid:
        raise ValueError("队列包含本地数据集以外的图。")
    for key, code in zip(ids, codes):
        if code == "-":
            continue
        if key in current and current[key] != code and not replace:
            raise ValueError("修正已有标签需要 --replace。")
        current[key] = code
    (home / "screens").mkdir(parents=True, exist_ok=True)
    save_json(annotation_path(home), {"classes": CLASSES, "labels": current})
    return {"labeled": len(current), "counts": dict(Counter(current.values()))}


def frame(home, key):
    payload = dataset.image_path(home / "data", key).read_bytes()
    if hashlib.sha256(payload).hexdigest() != key:
        raise ValueError(f"截图校验失败 {key}")
    with Image.open(io.BytesIO(payload)) as im:
        return im.convert("RGB")


def descriptor(image):
    """Use layout, colour and edges, preserving the center 16:9 game viewport."""
    import numpy as np
    w, h = image.size
    scale = min(w / 16, h / 9)
    x, y = (w - 16 * scale) / 2, (h - 9 * scale) / 2
    im = image.resize((192, 108), Image.Resampling.BILINEAR, box=(x, y, w-x, h-y))
    rgb = np.asarray(im, dtype=np.float32) / 255
    gray = np.asarray(im.convert("L"), dtype=np.float32) / 255
    gy, gx = np.gradient(gray)

    def norm(array):
        vec = array.ravel()
        return vec / max(float(np.linalg.norm(vec)), 1e-5)

    def pool(array):
        return array.reshape(18, 6, 32, 6).mean(axis=(1, 3))

    color = np.asarray(im.resize((16, 9)), dtype=np.float32)
    block = np.concatenate([
        norm(color - color.mean()), norm(pool(gray) - gray.mean()),
        norm(pool(np.abs(gx))), norm(pool(np.abs(gy))),
        norm(pool((gray > .8).astype(np.float32))),
        .6 * norm(pool(rgb.max(axis=2) - rgb.min(axis=2))),
    ])
    return norm(block)


def partition(data, rows, days):
    """Hold out whole days including named sub-sessions, then remove train/val overlaps."""
    parts = {"train": [], "val": []}
    skipped = []
    available = {s[:10] for row in rows for s in row["sessions"]}
    if not days or not set(days) <= available:
        raise ValueError("验证日期必须有已审核的界面图。")
    for row in rows:
        in_val = {s[:10] in days for s in row["sessions"]}
        if len(in_val) != 1:
            skipped.append(row["id"])
        else:
            parts["val" if True in in_val else "train"].append(row)
    held = [dataset.signature(data, row) for row in parts["val"]]
    train = []
    for row in parts["train"]:
        sig = dataset.signature(data, row)
        if any(dataset.similar(sig, ref) for ref in held):
            skipped.append(row["id"])
        else:
            train.append(row)
    return train, parts["val"], skipped


def kernel(left, right):
    import numpy as np
    return np.exp(4 * (np.clip(left @ right.T, -1, 1) - 1))


def predict(refs, weights, codes, queries):
    import numpy as np
    scores = kernel(queries, refs) @ weights
    predictions = []
    for row in scores:
        first, second = np.argsort(-row)[:2]
        # Ridge scores are ranking signals, not probability estimates.
        gap = float(row[first] - row[second])
        code = str(codes[first])
        accepted = row[first] >= .45 and gap >= .25 and code != "x"
        predictions.append({"top": code, "suggestion": code if accepted else "-",
                            "score": round(float(row[first]), 4), "margin": round(gap, 4)})
    return predictions


def new_output(home, kind):
    out = home / "screens" / kind / (datetime.now().strftime("%Y%m%d-%H%M%S-") + uuid4().hex[:6])
    out.mkdir(parents=True)
    return out


def train(home, days):
    import numpy as np
    started = time.perf_counter()
    annotations = labels(home)
    data = home / "data"
    rows = [r for r in dataset.inventory(data) if r["id"] in annotations]
    if len(rows) != len(annotations):
        raise ValueError("界面标签与本机截图索引不一致。")
    train_rows, val, excluded = partition(data, rows, days)
    y = [annotations[r["id"]] for r in train_rows]
    codes = sorted(set(y))
    if len(codes) < 2 or not val:
        raise ValueError("需要至少两个训练类别和独立验证图。")
    refs = np.stack([descriptor(frame(home, r["id"])) for r in train_rows])
    # Kernel ridge fits small local datasets without external or pretrained weights.
    gram = kernel(refs, refs)
    gram.flat[::len(y) + 1] += .1
    weights = np.linalg.solve(gram, (np.array(y)[:, None] == codes).astype(np.float32))
    predictions = predict(refs, weights, codes, np.stack([descriptor(frame(home, r["id"])) for r in val]))
    for r, pred in zip(val, predictions):
        pred.update(id=r["id"], truth=annotations[r["id"]])
    accepted = [p for p in predictions if p["suggestion"] != "-"]
    stats = {"train": len(y), "validation": len(val), "excluded": len(excluded),
             "top1_correct": sum(p["top"] == p["truth"] for p in predictions),
             "suggested": len(accepted), "correct": sum(p["suggestion"] == p["truth"] for p in accepted),
             "seconds": round(time.perf_counter()-started, 3)}
    by_class = {}
    for code, name in CLASSES.items():
        group = [p for p in predictions if p["truth"] == code]
        by_class[name] = {"train": y.count(code), "val": len(group),
                          "correct": sum(p["suggestion"] == code for p in group),
                          "wrong": sum(p["suggestion"] == code and p["truth"] != code for p in accepted)}
    out = new_output(home, "runs")
    np.savez_compressed(out / "model.npz", refs=refs, weights=weights, codes=codes)
    save_json(out / "report.json", {"stats": stats, "classes": CLASSES, "by_class": by_class,
              "days": sorted(days), "excluded": excluded, "predictions": predictions,
              "train": [{"id": r["id"], "truth": c} for r, c in zip(train_rows, y)],
              "sha256": hashlib.sha256((out / "model.npz").read_bytes()).hexdigest()})
    return {**stats, "report": str(out / "report.json")}


def prepare(home, session=None, report=None):
    reviewed = labels(home)
    rows = [r for r in dataset.inventory(home / "data") if r["id"] not in reviewed and
            (session is None or session in r["sessions"])]
    rows.sort(key=lambda r: (r["sessions"][0], r["id"]))
    suggestions = {}
    if report and rows:
        import numpy as np
        run = json.loads(report.read_text(encoding="utf-8"))
        payload = report.with_name("model.npz").read_bytes()
        if run["classes"] != CLASSES or hashlib.sha256(payload).hexdigest() != run["sha256"]:
            raise ValueError("分类实验或权重校验失败。")
        rows = [r for r in rows if not any(s[:10] in run["days"] for s in r["sessions"])]
        with np.load(io.BytesIO(payload), allow_pickle=False) as model:
            for i in range(0, len(rows), 128):
                batch = rows[i:i+128]
                inputs = np.stack([descriptor(frame(home, r["id"])) for r in batch])
                preds = predict(model["refs"], model["weights"], model["codes"], inputs)
                suggestions.update((row["id"], p) for row, p in zip(batch, preds))
        rows.sort(key=lambda r: suggestions[r["id"]]["suggestion"])
    if not rows:
        return {"pending": 0, "sheets": []}
    out = new_output(home, "queues")
    sheets = []
    for start in range(0, len(rows), 80):
        batch = rows[start:start+80]
        sheet = Image.new("RGB", (1440, 88 * ((len(batch)+9)//10)))
        draw = ImageDraw.Draw(sheet)
        for j, row in enumerate(batch):
            x, y = j % 10 * 144, j // 10 * 88
            tile = frame(home, row["id"])
            tile.thumbnail((143, 73))
            sheet.paste(tile, (x, y+14))
            guess = suggestions.get(row["id"], {}).get("suggestion", "-")
            draw.text((x+2, y), f"{start+j}  {guess}  {row['id'][:8]}", "#cbeeff")
        target = out / f"{start:04d}.jpg"
        sheet.save(target, quality=84)
        sheets.append(str(target))
    save_json(out / "queue.json", {"ids": [r["id"] for r in rows], "suggestions": suggestions, "classes": CLASSES})
    (out / "labels.txt").write_text("\n".join("-"*min(10, len(rows)-i) for i in range(0,len(rows),10)))
    return {"pending": len(rows), "queue": str(out / "queue.json"), "sheets": sheets}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", type=Path, default=DEFAULT_HOME)
    commands = parser.add_subparsers(dest="action", required=True)
    queue = commands.add_parser("prepare")
    queue.add_argument("--session", type=session_id)
    queue.add_argument("--report", type=Path)
    label = commands.add_parser("label")
    label.add_argument("--queue", type=Path, required=True)
    label.add_argument("--replace", action="store_true")
    fit = commands.add_parser("train")
    fit.add_argument("--val-day", required=True, action="append")
    args = parser.parse_args()
    try:
        if args.action == "prepare":
            result = prepare(args.home, args.session, args.report)
        elif args.action == "label":
            text = args.queue.with_name("labels.txt").read_text(encoding="utf-8-sig")
            result = submit(args.home, args.queue, text, args.replace)
        else:
            if not all(re.fullmatch(r"\d{4}-\d\d-\d\d", d) for d in args.val_day):
                raise ValueError("请指定 YYYY-MM-DD 日期。")
            result = train(args.home, set(args.val_day))
        print(json.dumps(result, indent=2))
    except (OSError, ValueError, KeyError) as exc:
        parser.exit(2, f"{exc}\n")


if __name__ == "__main__":
    main()
