"""Review generic UI regions in compressed frames. No game, input or reward decisions."""
import argparse
from collections import Counter
import hashlib
import io
import json
import math
from pathlib import Path
import statistics
import time

if __package__:
    from .du_dataset import label, snapshot
    from .evaluate import load_split, predict_boxes, review
else:
    from du_dataset import label, snapshot
    from evaluate import load_split, predict_boxes, review

NAMES = ["reserve_counter", "power_counter", "action_pill"]
SIGNAL_NAMES = NAMES + [
    "mission_tracker", "objective_marker", "interaction_prompt", "notice_dot",
    "modal_dialog", "power_quote", "run_selector", "reward_overlay",
]


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write_json(path, value):
    with path.open("x", encoding="utf-8") as stream:
        json.dump(value, stream, indent=2, ensure_ascii=False, allow_nan=False)


def check_run(run, *, names=NAMES):
    # Only load locally trained weights the operator trusts. A digest identifies
    # the chosen run, it does not establish the provenance of an arbitrary .pt.
    run = run.resolve(strict=True)
    report = read_json(run / "validation_report.json")
    checkpoint = (run / report["checkpoint"]).resolve(strict=True)
    if (not checkpoint.is_relative_to(run) or checkpoint.suffix != ".pt" or
            hashlib.sha256(checkpoint.read_bytes()).hexdigest() != report["checkpoint_sha256"]):
        raise ValueError("权重路径或校验值与本次实验不一致")
    if [c["class"] for c in report["classes"]] != names or report["evaluation_only"] is not False:
        raise ValueError("需要本机训练的界面区域检测器及其原始报告")
    size = report["imgsz"]
    threshold = report["operating_confidence"]
    if (type(size) is not int or not 32 <= size <= 2048 or size % 32 or
            type(threshold) not in (int, float) or not .001 <= threshold <= 1):
        raise ValueError("图像尺寸或置信度无效")
    return report, checkpoint


def thumbnail(image):
    from PIL import ImageOps
    import numpy as np
    return np.asarray(ImageOps.fit(image.convert("RGB"), (64, 36)), dtype=np.int16)


def validate_rows(rows, *, names=NAMES):
    if not isinstance(rows, list) or not rows:
        raise ValueError("需要非空的人工审核记录列表")
    for row in rows:
        if isinstance(row, dict) and (row.get("reviewed", True) is not True or
                                      ("source_sha256" in row and row.get("reviewed") is not True)):
            raise ValueError("候选框需要逐帧人工核实后才能参加训练或评估")
        if (not isinstance(row, dict) or not isinstance(row.get("file"), str) or not row["file"].strip() or
                not isinstance(row.get("group"), str) or not row["group"].strip() or
                not isinstance(row.get("scene", "other"), str) or not isinstance(row.get("boxes"), list)):
            raise ValueError("需要审核过的文件、会话和框")
        found = {}
        for box in row["boxes"]:
            if not isinstance(box, list) or len(box) != 5:
                raise ValueError("每个框应包含类别和四个归一化坐标")
            label(box, names)
            if box[0] in NAMES[:2]:
                if box[0] in found:
                    raise ValueError("重复的资源栏标注")
                found[box[0]] = box[1:]
        if found and (len(found) != 2 or found[NAMES[0]][0] >= found[NAMES[1]][0]):
            raise ValueError("需要从左到右标注后备和普通开拓力")
    return rows


def heldout_rows(source, root, report, *, names=NAMES):
    """Cross-check both splits and reject train/test leakage before inference."""
    import numpy as np
    from PIL import Image
    base = Path(report["dataset"]).resolve(strict=True).parent
    root = root.resolve(strict=True)
    used, thumbs = set(), []
    for split in ("train", "val"):
        items, digest = load_split(base, split, len(names))
        if digest != report[split + "_sha256"]:
            raise ValueError("训练或验证快照与报告不一致")
        for item in items:
            used.add(hashlib.sha256(item["path"].read_bytes()).hexdigest())
            with Image.open(item["path"]) as frame:
                thumbs.append(thumbnail(frame))
    items, seen = [], set()
    for row in validate_rows(read_json(source), names=names):
        path = (root / row["file"]).resolve(strict=True)
        if not path.is_relative_to(root):
            raise ValueError("图片不在数据根目录")
        raw = path.read_bytes()
        key = hashlib.sha256(raw).hexdigest()
        if row.get("source_sha256", key) != key:
            raise ValueError("已审核的图片已变化")
        if key in used or key in seen:
            raise ValueError("测试样本完全重复或已用于训练、验证")
        with Image.open(io.BytesIO(raw)) as frame:
            if (frame.format != "JPEG" or frame.width * frame.height > 16_000_000 or
                    not 1.25 <= frame.width / frame.height <= 3):
                raise ValueError("请使用压缩后的游戏完整视口")
            view = thumbnail(frame)
        if any(np.abs(view - t).mean() < 4 for t in thumbs):
            raise ValueError(f"测试图与开发集近似重复，请按场景重分组并重新训练 {key[:12]}")
        seen.add(key)
        truth = []
        for box in row["boxes"]:
            truth.append({"class": names.index(box[0]), "xyxy": box[1:]})
        items.append({"id": key, "path": path, "scene": row.get("scene", "other"),
                      "group": row["group"], "truth": truth})
    return items


def wide_light_button(image, coords):
    """Filter outlined and small buttons. This check says nothing about the text."""
    import numpy as np
    x, y, x2, y2 = coords
    height = min(image.height, image.width * 9/16)
    w = (x2-x)*image.width
    h = (y2-y)*image.height
    if not (.22*height <= w <= .91*height and .03*height <= h <= .12*height and w >= 3.7*h):
        return False
    crop = image.crop((int(x*image.width), int(y*image.height), math.ceil(x2*image.width), math.ceil(y2*image.height)))
    rgb = np.asarray(crop.convert("RGB"))
    bright = np.min(rgb, axis=2) > 185
    gold = (rgb[:, :, 0] > 204) & (rgb[:, :, 1] > 136) & (rgb[:, :, 2] < 156)
    return (bright | gold).mean() >= .53


def review_regions(image, predictions, threshold):
    """Require an unambiguous, adjacent pair. Never emit a click or a number."""
    if type(threshold) not in (int, float) or not math.isfinite(threshold) or not .001 <= threshold <= 1:
        raise ValueError("置信度无效")
    chosen = [[] for _ in NAMES]
    for box in predictions:
        if not isinstance(box, dict):
            continue
        score, coords, cid = box.get("score"), box.get("xyxy"), box.get("class")
        if (type(cid) is not int or not 0 <= cid < len(NAMES) or
                type(score) not in (int, float) or not math.isfinite(score) or not threshold <= score <= 1 or
                not isinstance(coords, (tuple, list)) or len(coords) != 4 or
                not all(type(n) in (float, int) and math.isfinite(n) for n in coords)):
            continue
        x, y, x2, y2 = coords
        if 0 <= x < x2 <= 1 and 0 <= y < y2 <= 1:
            chosen[cid].append(coords)
    regions = []
    if len(chosen[0]) == len(chosen[1]) == 1:
        a, b = chosen[0][0], chosen[1][0]
        if (a[0] > .32 and max(a[3], b[3]) < .30 and -.015 <= b[0] - a[2] <= .065 and
                abs(a[1] + a[3] - b[1] - b[3]) < .04 and
                all(.025 < box[2] - box[0] < .19 and .012 < box[3] - box[1] < .105 for box in (a, b))):
            regions.append(("counters", [a[0], min(a[1], b[1]), b[2], max(a[3], b[3])]))
    if 0 < len(chosen[2]) <= 4:
        for x, y, x2, y2 in sorted(chosen[2]):
            if y >= .5 and wide_light_button(image, [x, y, x2, y2]):
                regions.append(("button", [x, y, x2, y2]))
    return [{"kind": kind, "readOnly": True,
             "xyxy": [max(0, x - .016), max(0, y - .025), min(1, x2 + .016), min(1, y2 + .025)]}
            for kind, (x, y, x2, y2) in regions]


def crop_for_review(image, region):
    x, y, x2, y2 = region["xyxy"]
    box = math.floor(x*image.width), math.floor(y*image.height), math.ceil(x2*image.width), math.ceil(y2*image.height)
    output = io.BytesIO()
    image.crop(box).convert("RGB").save(output, "JPEG", quality=85)
    return output.getvalue()


def suggest(path, predict, threshold, output):
    """Offer local review crops only. Do not declare a task, a cost or a valid button."""
    from PIL import Image
    raw = path.read_bytes()
    key = hashlib.sha256(raw).hexdigest()
    with Image.open(io.BytesIO(raw)) as image:
        if (image.format != "JPEG" or image.width * image.height > 16_000_000 or
                not 1.25 <= image.width / image.height <= 3):
            raise ValueError("需要压缩的横向游戏截图")
        regions = review_regions(image, predict(image), threshold)
        for index, region in enumerate(regions):
            name = f"{key}-{index}.jpg"
            with (output / name).open("xb") as target:
                target.write(crop_for_review(image, region))
            region["file"] = name
    report = {"image": key, "readOnly": True, "regions": regions}
    write_json(output / "regions.json", report)
    return report


def percentile(values, fraction):
    return round(sorted(values)[math.ceil(fraction * len(values)) - 1], 2)


def evaluate_rows(items, predict, threshold, output, *, keep_crops=False):
    from PIL import Image
    timings, crop_sizes, original_sizes = [], [], []
    all_regions, counters = [], Counter()
    # Warm up with an artificial frame of a known size, excluding cold start.
    t0 = time.perf_counter()
    predict(Image.new("RGB", (1200, 675)))
    warmup = round((time.perf_counter() - t0) * 1000, 2)
    for item in items:
        raw = item["path"].read_bytes()
        if hashlib.sha256(raw).hexdigest() != item["id"]:
            raise ValueError("测试样本已改变")
        with Image.open(io.BytesIO(raw)) as source:
            start = time.perf_counter()
            predictions = predict(source)
            timings.append((time.perf_counter() - start)*1000)
            regions = review_regions(source, predictions, threshold)
            for index, region in enumerate(regions):
                crop = crop_for_review(source, region)
                counters[region["kind"]] += 1
                if keep_crops:
                    name = f"{item['id']}-{index}.jpg"
                    (output / name).write_bytes(crop)
                    region["file"] = name
                if region["kind"] == "counters":
                    original_sizes.append(len(raw))
                    crop_sizes.append(len(crop))
            all_regions.append({"image": item["id"], "scene": item["scene"], "regions": regions})
            item["predictions"] = predictions
    rows, detail = review(items, NAMES, threshold)
    by_scene = {}
    for scene in sorted(set(item["scene"] for item in items)):
        subset = [item for item in items if item["scene"] == scene]
        by_scene[scene] = {"frames": len(subset), "classes": review(subset, NAMES, threshold)[0]}
    # A usable crop must include the entire annotated object. Check the
    # compound region only when both annotated counters are present.
    region_stats = Counter()
    for item, proposal in zip(items, all_regions):
        for cid, kind in [(0, "counters"), (2, "button")]:
            truth = [b["xyxy"] for b in item["truth"] if b["class"] == cid]
            if cid == 0:
                other = [b["xyxy"] for b in item["truth"] if b["class"] == 1]
                if len(truth) != len(other) or len(other) > 1:
                    raise ValueError("每个资源栏需要一对已审核的普通和后备体力框")
                if truth:
                    first, second = truth[0], other[0]
                    truth = [[min(first[0], second[0]), min(first[1], second[1]),
                              max(first[2], second[2]), max(first[3], second[3])]]
            region_stats[kind + "_expected"] += len(truth)
            for region in proposal["regions"]:
                if region["kind"] != kind:
                    continue
                x, y, x2, y2 = region["xyxy"]
                matches = [b for b in truth if x <= b[0] and y <= b[1] and x2 >= b[2] and y2 >= b[3]]
                if len(matches) == 1:
                    truth.remove(matches[0])
                    region_stats[kind + "_covered"] += 1
                else:
                    region_stats[kind + "_extra_or_clipped"] += 1
    stats = {"frames": len(items), "classes": rows, "by_scene": by_scene, "coverage": dict(region_stats),
             "exact_frames": sum(not row["missed_ground_truth_indices"] and
                                 not row["false_positives"] for row in detail),
             "cpu_ms": {"first_prediction": warmup, "median": round(statistics.median(timings), 2),
                        "p95": percentile(timings, .95)},
             "review_regions": dict(counters), "counter_crop_bytes": sum(crop_sizes),
             "counter_frame_bytes": sum(original_sizes)}
    write_json(output / "detections.json", detail)
    write_json(output / "regions.json", all_regions)
    return stats


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="mode", required=True)
    build = sub.add_parser("snapshot")
    build.add_argument("files", nargs="+", type=Path)
    build.add_argument("--val", action="append", required=True)
    measure = sub.add_parser("evaluate")
    measure.add_argument("--test", type=Path, required=True)
    measure.add_argument("--crops", action="store_true")
    preview = sub.add_parser("suggest")
    preview.add_argument("--image", type=Path, required=True)
    for cmd in (measure, preview):
        cmd.add_argument("--run", type=Path, required=True)
    for cmd in (build, measure):
        cmd.add_argument("--root", required=True, type=Path)
    for cmd in (build, measure, preview):
        cmd.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    if args.mode == "snapshot":
        for source in args.files:
            validate_rows(read_json(source))
        print(json.dumps(snapshot(args.files, args.root, args.out, set(args.val), names=NAMES)))
        return
    report, checkpoint = check_run(args.run)
    if args.mode == "evaluate":
        items = heldout_rows(args.test, args.root, report)
    args.out.mkdir(exist_ok=False, parents=True)
    if __package__:
        from .train import names_list, offline_yolo
    else:
        from train import names_list, offline_yolo
    import torch
    torch.set_num_threads(1)
    yolo, _ = offline_yolo(args.out)
    model = yolo(str(checkpoint), task="detect")
    if model.task != "detect" or names_list(model.names) != NAMES:
        raise ValueError("权重类别顺序不匹配")

    def predict(image):
        return predict_boxes(model, image, imgsz=report["imgsz"], device="cpu", floor=.001)

    threshold = report["operating_confidence"]
    if args.mode == "suggest":
        print(json.dumps(suggest(args.image, predict, threshold, args.out)))
        return
    stats = evaluate_rows(items, predict, threshold, args.out, keep_crops=args.crops)
    stats.update(checkpoint_sha256=report["checkpoint_sha256"], imgsz=report["imgsz"],
                 threshold=threshold, iou=.5, readOnly=True)
    write_json(args.out / "metrics.json", stats)
    print(json.dumps({k: v for k, v in stats.items() if k != "by_scene"}))


if __name__ == "__main__":
    main()
