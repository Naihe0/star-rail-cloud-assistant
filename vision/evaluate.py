"""Per-image error review and class-aware AP at IoU 0.5 for local UI screenshots."""

from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path


def read_boxes(file, class_count):
    boxes = []
    for line in file.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        cid, x, y, w, h = line.split()
        cid = int(cid)
        x, y, w, h = map(float, (x, y, w, h))
        box = (x - w / 2, y - h / 2, x + w / 2, y + h / 2)
        if not 0 <= cid < class_count or not all(math.isfinite(v) for v in box):
            raise ValueError(f"类别或坐标无效: {file}")
        if w <= 0 or h <= 0 or min(box) < -1e-6 or max(box) > 1.000001:
            raise ValueError(f"边界框超出图像: {file}")
        boxes.append({"class": cid, "xyxy": list(box)})
    return boxes


def load_split(root, split, class_count):
    image_dir = root / "images" / split
    labels = root / "labels" / split
    items = []
    digest = hashlib.sha256()
    for image in sorted(image_dir.rglob("*")):
        if image.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp", ".bmp"}:
            continue
        relative = image.relative_to(image_dir)
        label = labels / relative.with_suffix(".txt")
        if not label.is_file():
            raise ValueError(f"图像缺少已审核的标签文件: {image}")
        truth = read_boxes(label, class_count)
        for value in [relative.as_posix().encode(), hashlib.sha256(image.read_bytes()).digest(),
                      hashlib.sha256(label.read_bytes()).digest()]:
            digest.update(len(value).to_bytes(8, "big"))
            digest.update(value)
        items.append({"id": relative.as_posix(), "path": image, "truth": truth})
    if not items or not any(item["truth"] for item in items):
        raise ValueError(f"{split} 集需要已审核的正例。")
    return items, digest.hexdigest()


def iou(a, b):
    overlap = max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(0, min(a[3], b[3]) - max(a[1], b[1]))
    area_a = (a[2] - a[0]) * (a[3] - a[1])
    area_b = (b[2] - b[0]) * (b[3] - b[1])
    return overlap / (area_a + area_b - overlap) if overlap > 0 else 0


def ap50(ranked, support):
    """101-point interpolated precision, with detections sorted by confidence."""
    if not support:
        return None
    best = [0.0] * 101
    hits = 0
    for rank, (score, matched) in enumerate(ranked, 1):
        if not matched:
            continue
        hits += 1
        index = 100 * hits // support
        best[index] = max(best[index], hits / rank)
    for index in range(99, -1, -1):
        best[index] = max(best[index], best[index + 1])
    return sum(best) / 101


def review(items, names, threshold):
    """Match once per image and class. Keep low-score matches for AP only."""
    support = Counter()
    ranks = defaultdict(list)
    reviews = []
    for item in items:
        truth = item["truth"]
        support.update(b["class"] for b in truth)
        used = set()
        visible_hits = set()
        visible = []
        for pred in sorted(item["predictions"], key=lambda p: -p["score"]):
            cid = pred["class"]
            matching = [(iou(pred["xyxy"], b["xyxy"]), idx) for idx, b in enumerate(truth)
                        if idx not in used and b["class"] == cid]
            overlap, idx = max(matching, default=(0, -1))
            hit = overlap >= 0.5
            if hit:
                used.add(idx)
            ranks[cid].append((pred["score"], hit))
            if pred["score"] >= threshold:
                visible.append({**pred, "matched": hit})
                if hit:
                    visible_hits.add(idx)
        reviews.append({"image": item["id"], "ground_truth": truth, "predictions": visible,
                        "false_positives": sum(not b["matched"] for b in visible),
                        "missed_ground_truth_indices": [i for i in range(len(truth)) if i not in visible_hits]})

    rows = []
    for cid, name in enumerate(names):
        detections = sorted(ranks[cid], key=lambda p: -p[0])
        at_threshold = [hit for score, hit in detections if score >= threshold]
        hits = sum(at_threshold)
        rows.append({
            "class": name, "support": support[cid], "tp": hits, "fp": len(at_threshold) - hits,
            "fn": support[cid] - hits, "ap50": ap50(detections, support[cid]),
            "precision": hits / len(at_threshold) if at_threshold else None,
            "recall": hits / support[cid] if support[cid] else None,
        })
    return rows, reviews


def render_examples(items, reviews, names, directory, limit=6):
    from PIL import Image, ImageDraw
    directory.mkdir()
    images = {item["id"]: item["path"] for item in items}
    ranked = sorted(reviews, key=lambda r: -(r["false_positives"] + len(r["missed_ground_truth_indices"])))
    files = []
    for n, row in enumerate(ranked[:limit], 1):
        with Image.open(images[row["image"]]) as original:
            frame = original.convert("RGB")
        frame.thumbnail((1280, 800))
        draw = ImageDraw.Draw(frame)
        for prefix, boxes, color in [("GT", row["ground_truth"], "lime"), ("P", row["predictions"], "orange")]:
            for b in boxes:
                x1, y1, x2, y2 = b["xyxy"]
                rect = (x1 * frame.width, y1 * frame.height, x2 * frame.width, y2 * frame.height)
                draw.rectangle(rect, outline=color, width=2)
                title = f"{prefix} {names[b['class']]}"
                if "score" in b:
                    title += f" {b['score']:.2f}"
                draw.text((rect[0], max(0, rect[1] - 12)), title, fill=color, stroke_width=1, stroke_fill="black")
        file = directory / f"{n:02d}.jpg"
        frame.save(file, quality=83)
        files.append({"image": row["image"], "review": f"{directory.name}/{file.name}"})
    return files


def predict_boxes(model, image, *, imgsz, device, floor):
    result = model.predict(source=image.convert("RGB"), imgsz=imgsz, device=device,
                           conf=floor, iou=0.7, max_det=300, save=False, verbose=False, rect=False)[0]
    boxes = result.boxes.cpu()
    return [
        {"class": int(cid), "score": float(score), "xyxy": rect}
        for cid, score, rect in zip(boxes.cls.tolist(), boxes.conf.tolist(), boxes.xyxyn.tolist())
    ]


def validate(model, items, names, out, *, imgsz, device, threshold):
    prediction_floor = 0.001
    for item in items:
        # Pillow supports non-ASCII Windows paths. Keep the source on disk immutable.
        from PIL import Image
        with Image.open(item["path"]) as source:
            item["predictions"] = predict_boxes(model, source, imgsz=imgsz, device=device, floor=prediction_floor)
    rows, reviews = review(items, names, threshold)
    scores = [row["ap50"] for row in rows if row["ap50"] is not None]
    examples = render_examples(items, reviews, names, out / "review")
    (out / "image_results.json").write_text(json.dumps(reviews, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"validation_images": len(items), "iou_threshold": 0.5, "prediction_floor": prediction_floor,
            "operating_confidence": threshold, "max_detections": 300, "nms_iou": 0.7,
            "mean_ap50_supported_classes": sum(scores) / len(scores) if scores else None,
            "classes": rows, "examples": examples,
            "method": "AP50 uses 101 recall points and confidence-ranked single matches at IoU >= 0.5. "
                      "TP, FP, FN, precision and recall use the stated operating confidence. "
                      "Undefined precision/recall/AP are null."}
