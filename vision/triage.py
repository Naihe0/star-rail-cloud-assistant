"""Rank pending screenshots and preview likely Stellar Jade icons for offline review."""
import argparse
from contextlib import closing, redirect_stdout
import hashlib
import io
import json
import os
from pathlib import Path
import sqlite3
import sys
import time
from uuid import uuid4

from PIL import Image, ImageDraw

import dataset
import release_models
from evaluate import predict_boxes
from task import DEFAULT_HOME, session_id
from train import names_list, offline_yolo


FLOOR = 0.05
TILE_WIDTH = 264
CROP_HEIGHT = 116


def atomic_write(path, data):
    temporary = path.with_name(f".{path.name}.{uuid4().hex}.tmp")
    try:
        temporary.write_bytes(data)
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def pending_rows(data, heldout, session):
    uri = (data / "index.sqlite").resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        names = json.loads(db.execute("SELECT value FROM metadata WHERE key='classes'").fetchone()[0])
        if names != dataset.class_names():
            raise ValueError("数据集与本机类别表不一致。")
        return [row for row in dataset.records(db) if row["boxes"] is None
                and (not session or session in row["sessions"]) and heldout.isdisjoint(row["sessions"])]


def checkpoint(home):
    if not (home / "last-completed.json").exists():
        path = release_models.installed_path(home, "jade")
        if not path.is_file():
            raise FileNotFoundError("请先训练本机星琼检测器或安装可选发布权重。")
        spec = release_models.MODELS["jade"]
        release_models.verify(path.read_bytes(), "jade")
        return ({"run_id": release_models.RUN, "val_sessions": []}, path,
                {"checkpoint_sha256": spec["sha256"], "imgsz": spec["size"],
                 "operating_confidence": spec["threshold"]})
    state = json.loads((home / "last-completed.json").read_text(encoding="utf-8"))
    run = (home / "runs" / state["run_id"]).resolve()
    if run.parent != (home / "runs").resolve():
        raise ValueError("实验目录应位于本机 runs 下。")
    weights = run / "weights/best.pt"
    report = json.loads((run / "validation_report.json").read_text(encoding="utf-8"))
    if hashlib.sha256(weights.read_bytes()).hexdigest() != report["checkpoint_sha256"]:
        raise ValueError("权重校验失败。")
    if [entry["class"] for entry in report["classes"]] != ["stellar_jade_icon"]:
        raise ValueError("需要星琼图标检测实验。")
    return state, weights, report


def load_detector(out, weights):
    import torch
    if weights.suffix == ".npz":
        model = release_models.load_public(weights, "jade", out)
    else:
        yolo, _ = offline_yolo(out)
        model = yolo(str(weights), task="detect")
    if model.task != "detect" or names_list(model.names) != dataset.class_names():
        raise ValueError("模型或类别表不匹配。")
    return model, "0" if torch.cuda.is_available() else "cpu"


def likely_covered(image, proposal):
    """Set aside a gold check over a weekly reward, without changing a label."""
    width, height = image.size
    if width < 768 or height < 432:
        return False
    scale = min(width / 1120, height / 630)
    left, top, right, bottom = (round(v * n) for v, n in zip(proposal["xyxy"], image.size * 2))
    x = (left + right - width) / (2 * scale) + 560
    y = (top + bottom - height) / (2 * scale) + 315
    # Only the 3600 and 12600 slots on the known ten-tier layout.
    if min(abs(x - 193), abs(x - 701)) > 6 or abs(y - 299) > 6:
        return False
    if not all(16 * scale <= n <= 40 * scale for n in (right - left, bottom - top)):
        return False
    region = image.crop((left, top, right, bottom)).convert("RGB")
    gold = dark = 0
    for rgb_count, (r, g, b) in region.getcolors(maxcolors=region.width * region.height):
        if b > 155 and b - r > 25 and g - r > 12:
            return False
        if r > 135 and g > 110 and r - b > 25 and g - b > 13:
            gold += rgb_count
        if max(r, g, b) < 130:
            dark += rgb_count
    area = region.width * region.height
    return .10 * area <= gold <= .45 * area and dark >= .35 * area


def render_preview(image, proposals):
    # Include quantities displayed beneath a reward card or to the right of the icon.
    sheet = Image.new("RGB", (TILE_WIDTH, CROP_HEIGHT * len(proposals)), "#171b24")
    for index, proposal in enumerate(proposals):
        left, top, right, bottom = (v * n for v, n in zip(proposal["xyxy"], image.size * 2))
        w, h = right - left, bottom - top
        x, y = max(0, int(left - w)), max(0, int(top - h * .45))
        # The smallest icons often precede a horizontal "Stellar Jade × N" toast.
        right_margin = 9 if w < .028 * image.width else 5
        crop = image.crop((x, y, min(image.width, round(right + right_margin * w)),
                           min(image.height, round(bottom + 1.7 * h))))
        outline = (left - x, top - y, right - x, bottom - y)
        ImageDraw.Draw(crop).rectangle(outline, outline="#f7c446", width=1)
        crop.thumbnail((TILE_WIDTH - 4, CROP_HEIGHT - 20), Image.Resampling.LANCZOS)
        offset = index * CROP_HEIGHT
        ImageDraw.Draw(sheet).text((3, offset), f"{proposal['score']:.3f}", fill="white")
        sheet.paste(crop, (2, offset + 16))
    buffer = io.BytesIO()
    sheet.save(buffer, "JPEG", quality=88, optimize=True)
    return buffer.getvalue()


def review_sheets(output, candidates):
    """Pack representative icon crops into bounded JPEGs for a first pass."""
    columns, rows = 4, 4
    width, height = TILE_WIDTH, CROP_HEIGHT + 20
    pages = []
    sheet = None
    used = 0

    def save_page():
        target = output / f"preview-{len(pages) + 1:03}.jpg"
        area = (0, 0, width * columns, height * ((used + columns - 1) // columns))
        buffer = io.BytesIO()
        sheet.crop(area).save(buffer, "JPEG", quality=88, optimize=True)
        atomic_write(target, buffer.getvalue())
        pages.append(str(target))

    for item in candidates:
        if item["similar_to"] is not None:
            continue
        with Image.open(item["preview"]) as preview:
            for index in range(len(item["proposals"])):
                if not used:
                    sheet = Image.new("RGB", (width * columns, height * rows), "#10131b")
                x, y = used % columns * width, used // columns * height
                label = f"{item['id'][:12]}    {index + 1}/{len(item['proposals'])}"
                ImageDraw.Draw(sheet).text((x + 3, y + 2), label, fill="#9ddbd0")
                tile = preview.crop((0, index * CROP_HEIGHT, width, (index + 1) * CROP_HEIGHT))
                sheet.paste(tile, (x, y + 18))
                used += 1
                if used == columns * rows:
                    save_page()
                    used = 0
    if used:
        save_page()
    return pages


def triage(home, session=None):
    started = time.perf_counter()
    state, weights, report = checkpoint(home)
    data = home / "data"
    rows = pending_rows(data, set(state["val_sessions"]), session)
    digest = report["checkpoint_sha256"]
    size = report["imgsz"]
    cache = home / "triage/cache" / f"{digest}-{size}-{FLOOR}-v1"
    cache.mkdir(parents=True, exist_ok=True)
    output = home / "triage" / state["run_id"] / (session or "all")
    output.mkdir(parents=True, exist_ok=True)
    threshold = report["operating_confidence"]
    model = None
    candidates = []
    obscured = []
    signatures = {}
    hits = 0
    for row in rows:
        key = row["id"]
        path = dataset.image_path(data, key)
        cached = cache / f"{key}.json"
        if cached.exists():
            proposals = json.loads(cached.read_text(encoding="utf-8"))
            hits += 1
        else:
            if model is None:
                model, device = load_detector(output, weights)
            raw = path.read_bytes()
            if hashlib.sha256(raw).hexdigest() != key:
                raise ValueError(f"截图校验失败 {key}")
            with Image.open(io.BytesIO(raw)) as image:
                proposals = predict_boxes(model, image, imgsz=size, device=device, floor=FLOOR)
            atomic_write(cached, json.dumps(proposals).encode())
        if not proposals:
            continue
        # Keep the whole frame pending if any proposed box is obscured. A partial
        # draft could otherwise turn the covered icon into a false negative.
        with Image.open(path) as image:
            if any(likely_covered(image, proposal) for proposal in proposals):
                obscured.append({"id": key, "proposals": proposals})
                continue
        signatures[key] = dataset.signature(data, row)
        preview = cache / f"{key}-v2.jpg"
        if not preview.exists():
            with Image.open(path) as image:
                atomic_write(preview, render_preview(image.convert("RGB"), proposals))
        candidates.append({"id": key, "sessions": row["sessions"], "proposals": proposals,
                           "score": max(p["score"] for p in proposals), "preview": str(preview)})

    # Group for review order only. Similar frames may have different amounts.
    groups = []
    for item in sorted(candidates, key=lambda r: -r["score"]):
        sig = signatures[item["id"]]
        match = next((key for key, reference in groups if dataset.similar(sig, reference)), None)
        if match is None:
            groups.append((item["id"], sig))
        item["similar_to"] = match
    candidates.sort(key=lambda r: (r["similar_to"] is not None, -r["score"]))
    sheets = review_sheets(output, candidates)
    summary = {"checkpoint_sha256": digest, "session": session, "threshold": threshold,
               "eligible": len(rows), "cached": hits, "candidates": len(candidates),
               "obscured_frames": len(obscured),
               "above_threshold": sum(item["score"] >= threshold for item in candidates),
               "distinct_previews": len(groups), "sheets": sheets,
               "elapsed_seconds": round(time.perf_counter() - started, 3)}
    target = output / "summary.json"
    atomic_write(target, json.dumps({**summary, "items": candidates, "obscured": obscured}, indent=2).encode())
    return {**summary, "summary": str(target)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", type=Path, default=DEFAULT_HOME)
    parser.add_argument("--session", type=session_id)
    args = parser.parse_args()
    try:
        # Keep stdout machine-readable even on the first Ultralytics initialization.
        with redirect_stdout(sys.stderr):
            result = triage(args.home.resolve(), args.session)
        print(json.dumps(result, indent=2))
    except (OSError, ValueError, sqlite3.Error, KeyError) as exc:
        parser.exit(2, f"{exc}\n")


if __name__ == "__main__":
    main()
