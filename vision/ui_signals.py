"""Draft local labels, train from reviewed UI frames, evaluate, or pin a trusted run."""
from pathlib import Path
import argparse
from contextlib import redirect_stdout
import hashlib
import io
import json
import os
import re
import sqlite3
import statistics
import sys
import time
from uuid import uuid4

if __package__:
    from .ui_review import (SIGNAL_NAMES, check_run, heldout_rows, read_json, validate_rows,
                            write_json, snapshot, review, predict_boxes, percentile)
else:
    from ui_review import (SIGNAL_NAMES, check_run, heldout_rows, read_json, validate_rows,
                           write_json, snapshot, review, predict_boxes, percentile)


def build(files, root, out, held):
    for file in files:
        rows = validate_rows(read_json(file), names=SIGNAL_NAMES)
        if any("review_classes" in row for row in rows):
            raise ValueError("部分标注只可用于指定类别复测")
    return snapshot(files, root, out, held, names=SIGNAL_NAMES)


def pin(run, out, home):
    """Create a new, private pointer. Training cannot overwrite a selected model."""
    run, home = run.resolve(strict=True), home.resolve(strict=True)
    name = run.parent.name
    if (name == "ui-pack-v1" or not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", name) or
            run != home / "ui-lab" / name / "run"):
        raise ValueError("模型应来自本地 ui-lab 下的训练目录")
    report, _ = check_run(run, names=SIGNAL_NAMES)
    if report["imgsz"] not in range(320, 1025, 32):
        raise ValueError("模型输入尺寸不支持在线识别")
    config = dict(run=name, sha256=report["checkpoint_sha256"])
    out.parent.mkdir(parents=True, exist_ok=True)
    write_json(out, config)
    return config


def detector(run, out, device, *, report=None):
    if __package__:
        from .train import offline_yolo, names_list
    else:
        from train import offline_yolo, names_list
    checked, path = check_run(run, names=SIGNAL_NAMES)
    if report is not None and checked != report:
        raise ValueError("训练报告在校验后发生变化")
    YOLO, _ = offline_yolo(out)
    model = YOLO(str(path), task="detect")
    if model.task != "detect" or names_list(model.names) != SIGNAL_NAMES:
        raise ValueError("类别与模型不一致")

    def predict(image):
        return predict_boxes(model, image, imgsz=checked["imgsz"], device=device, floor=.05)[:24]

    return predict


def valid_predictions(boxes):
    if not isinstance(boxes, list) or len(boxes) > 24:
        return False
    for entry in boxes:
        if (not isinstance(entry, dict) or set(entry) != {"class", "score", "xyxy"} or
                type(entry["class"]) is not int or not 0 <= entry["class"] < len(SIGNAL_NAMES) or
                type(entry["score"]) not in (int, float) or not 0 <= entry["score"] <= 1):
            return False
        box = entry["xyxy"]
        if (not isinstance(box, list) or len(box) != 4 or
                not all(type(v) in (int, float) and 0 <= v <= 1 for v in box) or
                box[0] >= box[2] or box[1] >= box[3]):
            return False
    return True


class ProposalCache:
    """Cache only raw detector outputs, never labels or a review decision."""
    def __init__(self, folder, digest, size, device):
        identity = ["ui-proposals-v1", digest, size, device, SIGNAL_NAMES, .05, 24]
        self.key = hashlib.sha256(json.dumps(identity).encode()).hexdigest()
        self.folder = folder / self.key
        self.folder.mkdir(parents=True, exist_ok=True)
        self.hits = 0

    def predict(self, raw, image, infer):
        digest = hashlib.sha256(raw).hexdigest()
        path = self.folder / (digest + ".json")
        if path.is_file() and path.stat().st_size <= 32768:
            try:
                saved = read_json(path)
                if (isinstance(saved, dict) and saved.get("model") == self.key and
                        saved.get("image") == digest and valid_predictions(saved.get("boxes"))):
                    self.hits += 1
                    return saved["boxes"]
            except (ValueError, OSError):
                pass
        boxes = infer(image)
        if not valid_predictions(boxes):
            raise ValueError("模型输出的候选框无效")
        temporary = path.with_name(uuid4().hex + ".tmp")
        try:
            write_json(temporary, dict(model=self.key, image=digest, boxes=boxes))
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)
        return boxes


def draft(root, session, out, predict, limit, *, cache=None):
    """Include zero-detection frames. A candidate or absence is never a label."""
    from PIL import Image, ImageDraw
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}(?:-[a-z0-9_-]{1,48})?", session):
        raise ValueError("采样会话无效")
    if type(limit) is not int or not 1 <= limit <= 500:
        raise ValueError("每批仅支持 1 至 500 张")
    root = root.resolve(strict=True)
    db = sqlite3.connect((root / "index.sqlite").as_uri() + "?mode=ro", uri=True)
    try:
        ids = [r[0] for r in db.execute(
            "SELECT DISTINCT id FROM sightings WHERE session=? ORDER BY id LIMIT ?", (session, limit))]
    finally:
        db.close()
    if not ids:
        raise ValueError("采样会话为空，请先执行 collect")
    rows, scores = [], []
    for idx, sample_id in enumerate(ids):
        if not re.fullmatch("[a-f0-9]{64}", sample_id):
            raise ValueError("非法样本编号")
        name = f"samples/{sample_id}/image.jpg"
        path = (root / name).resolve(strict=True)
        if not path.is_relative_to(root):
            raise ValueError("图片不在数据根目录")
        raw = path.read_bytes()
        with Image.open(io.BytesIO(raw)) as im:
            if im.format != "JPEG" or im.width * im.height > 16_000_000 or not 1.25 <= im.width / im.height <= 3:
                raise ValueError("需要压缩后的完整游戏视口")
            boxes = predict(im) if cache is None else cache.predict(raw, im, predict)
            suggestions = [b for b in boxes if b["score"] >= (.15 if SIGNAL_NAMES[b["class"]] ==
                                                                "objective_marker" else .35)]
            labels = [[SIGNAL_NAMES[b["class"]], *b["xyxy"]] for b in suggestions]
            rows.append(dict(file=name, group=session, source_sha256=hashlib.sha256(raw).hexdigest(),
                             scene="other", reviewed=False, boxes=labels))
            scores.append(dict(id=sample_id, predictions=boxes))
            if idx % 12 == 0:
                sheet = Image.new("RGB", (3*384, min(4, (len(ids)-idx+2)//3)*236), "#151824")
            tile = im.convert("RGB")
            tile.thumbnail((382, 214))
            overlay = ImageDraw.Draw(tile)
            for b in suggestions:
                rect = [round(x*n) for x, n in zip(b["xyxy"], tile.size*2)]
                overlay.rectangle(rect, outline="#61e7e3")
                overlay.text(tuple(rect[:2]), str(b["class"]), fill="yellow", stroke_width=1, stroke_fill="black")
            x, y = idx % 3 * 384, idx % 12 // 3 * 236
            sheet.paste(tile, (x, y+18))
            ImageDraw.Draw(sheet).text((x, y), f"{idx+1:03}  {sample_id[:12]}  {len(labels)} boxes", fill="white")
            if (idx+1) % 12 == 0 or idx+1 == len(ids):
                with (out / f"preview-{idx//12+1:03}.jpg").open("xb") as stream:
                    sheet.save(stream, "JPEG", quality=82, optimize=True)
    write_json(out / "proposals.json", dict(names=SIGNAL_NAMES, frames=scores))
    write_json(out / "review.json", rows)
    result = dict(images=len(rows), boxes=sum(len(r["boxes"]) for r in rows), reviewed=0)
    if cache is not None:
        result.update(cached=cache.hits, inferred=len(rows)-cache.hits)
    return result


def suggest_session(root, session, out, device, limit, *, run=None, pack=None, cache=None):
    """Verify the selected weights now. Only initialize PyTorch on a cache miss."""
    if (run is None) == (pack is None):
        raise ValueError("请选择一个训练目录或本机参数包")
    started = time.perf_counter()
    if pack is not None:
        if __package__:
            from . import release_models
        else:
            import release_models
        with pack.open("rb") as f:
            release_models.verify(f.read(release_models.MAX_SIZE+1), "ui")
        digest = release_models.UI_PACK["sha256"]
        size = release_models.UI_PACK["size"]
    else:
        report, _ = check_run(run, names=SIGNAL_NAMES)
        digest, size = report["checkpoint_sha256"], report["imgsz"]
    out.mkdir(parents=True, exist_ok=False)
    storage = ProposalCache(cache, digest, size, device) if cache is not None else None
    model = None

    def infer(image):
        nonlocal model
        if model is None:
            if pack is not None:
                model = release_models.load_public(pack, "ui", out)
            else:
                model = detector(run, out, device, report=report)
        if pack is not None:
            return predict_boxes(model, image, imgsz=size, device=device, floor=.05)[:24]
        return model(image)

    result = draft(root, session, out, infer, limit, cache=storage)
    result.update(sha256=digest, elapsed_seconds=round(time.perf_counter()-started, 3))
    return result


def check_groups(run_report, rows):
    """A different filename alone does not make a frame from the same session independent."""
    manifest = read_json(Path(run_report["dataset"]).parent / "manifest.json")
    dev = {r["group"] for r in manifest["frames"]}
    if any(row["group"] in dev for row in rows):
        raise ValueError("独立复测不能与开发快照共用会话组")


def evaluate(source, root, run, out, device, pack=None):
    from PIL import Image
    report, _ = check_run(run, names=SIGNAL_NAMES)
    rows = validate_rows(read_json(source), names=SIGNAL_NAMES)
    check_groups(report, rows)
    classes = rows[0].get("review_classes", SIGNAL_NAMES)
    if (not isinstance(classes, list) or not classes or not all(c in SIGNAL_NAMES for c in classes)
            or len(set(classes)) != len(classes) or
            any(r.get("review_classes", SIGNAL_NAMES) != classes for r in rows)):
        raise ValueError("每帧都要审核相同的目标类别")
    items = heldout_rows(source, root, report, names=SIGNAL_NAMES)
    out.mkdir(parents=True, exist_ok=False)
    digest = report["checkpoint_sha256"]
    if pack:
        if __package__:
            from . import release_models
        else:
            import release_models
        if digest != release_models.UI_PACK["source"]:
            raise ValueError("参数包与原始快照来源不一致")
        model = release_models.load_public(pack, "ui", out)
        digest = release_models.UI_PACK["sha256"]

        def predict(image):
            return predict_boxes(model, image, imgsz=report["imgsz"], device=device, floor=.05)[:24]
    else:
        predict = detector(run, out, device, report=report)
    predict(Image.new("RGB", (960, 540)))
    times = []
    for item in items:
        start = time.perf_counter()
        payload = item["path"].read_bytes()
        if hashlib.sha256(payload).hexdigest() != item["id"]:
            raise ValueError("复测图像发生变化")
        with Image.open(io.BytesIO(payload)) as im:
            item["predictions"] = predict(im)
        times.append(1000 * (time.perf_counter() - start))
    threshold = report["operating_confidence"]
    scores, _ = review(items, SIGNAL_NAMES, threshold)
    scores = [r for r in scores if r["class"] in classes]
    result = dict(images=len(items), sha256=digest, device=device,
                  confidence=threshold, iou=.5, classes=scores, median_ms=statistics.median(times),
                  p95_ms=percentile(times, .95), floor=.05, limit=24, imgsz=report["imgsz"])
    write_json(out / "metrics.json", result)
    write_json(out / "predictions.json", [dict(id=r["id"], predictions=r["predictions"]) for r in items])
    return result


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="mode", required=True)
    make = sub.add_parser("snapshot")
    test = sub.add_parser("evaluate")
    suggest = sub.add_parser("suggest")
    select = sub.add_parser("pin")
    for p in [make, test, suggest]:
        p.add_argument("--root", required=True, type=Path)
    for p in [make, test, suggest, select]:
        p.add_argument("--out", required=True, type=Path)
    for p in [select, test]:
        p.add_argument("--run", required=True, type=Path)
    for p in [test, suggest]:
        p.add_argument("--device", default="cpu")
    select.add_argument("--home", required=True, type=Path)
    suggest.add_argument("--session", required=True)
    suggest.add_argument("--limit", type=int, default=60)
    weights = suggest.add_mutually_exclusive_group(required=True)
    weights.add_argument("--run", type=Path)
    weights.add_argument("--pack", type=Path, help="use a pinned UI pack without the training snapshot")
    suggest.add_argument("--cache", type=Path, help="reuse suggestions from unchanged local JPEGs")
    make.add_argument("files", nargs="+", type=Path)
    make.add_argument("--val", action="append", required=True)
    test.add_argument("file", type=Path)
    test.add_argument("--pack", type=Path, help="verify and evaluate the local numeric pack from this exact run")
    args = ap.parse_args()
    if args.mode == "snapshot":
        result = build(args.files, args.root, args.out, set(args.val))
    elif args.mode == "pin":
        result = pin(args.run, args.out, args.home)
    else:
        if args.device != "cpu" and not args.device.isdigit():
            ap.error("choose cpu or a local CUDA device index")
        if args.mode == "suggest":
            with redirect_stdout(sys.stderr):
                result = suggest_session(args.root, args.session, args.out, args.device, args.limit,
                                         run=args.run, pack=args.pack, cache=args.cache)
        else:
            result = evaluate(args.file, args.root, args.run, args.out, args.device, args.pack)
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
