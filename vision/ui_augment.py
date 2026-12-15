"""Augment sparse, reviewed interface targets inside the training split only."""
import argparse
from collections import Counter
import hashlib
import io
import json
from pathlib import Path
import random

from PIL import Image, ImageFilter, ImageEnhance

if __package__:
    from .du_dataset import label
    from .ui_review import SIGNAL_NAMES, read_json, write_json, snapshot, validate_rows
else:
    from du_dataset import label
    from ui_review import SIGNAL_NAMES, read_json, write_json, snapshot, validate_rows


def to_px(im, box):
    return tuple(round(f * v) for f, v in zip(box[1:], im.size * 2))


def overlaps(box, region):
    a, b, c, d = box
    x, y, u, v = region
    return a < u and b < v and x < c and y < d


def augment(source, out, markers=80, dialogs=24, seed=17):
    """Re-export after the original SHA and thumbnail split checks. Never draw on val."""
    source = source.resolve(strict=True)
    rows = validate_rows(read_json(source / "manifest.json")["frames"], names=SIGNAL_NAMES)
    train = [r for r in rows if r["split"] == "train"]
    if any(type(n) is not int or not 0 <= n <= 1000 for n in (markers, dialogs)):
        raise ValueError("增强张数超出范围")
    rng = random.Random(seed)
    fields = [r for r in train if any(b[0] in ("mission_tracker", "interaction_prompt")
                                     for b in r["boxes"]) and not any(
        b[0] in ("modal_dialog", "reward_overlay") for b in r["boxes"])]
    targets = {name: [(r, b) for r in train for b in r["boxes"] if b[0] == name]
               for name in ("objective_marker", "modal_dialog")}
    if (markers and (not targets["objective_marker"] or not fields)) or (
            dialogs and not targets["modal_dialog"]):
        raise ValueError("需要训练组内的已审核背景和目标")
    # Paths are generated from verified content hashes, never from the annotation path.
    import re
    base = []
    for row in rows:
        split, digest = row["split"], row["sha256"]
        if split not in ("train", "val") or not re.fullmatch("[a-f0-9]{64}", digest):
            raise ValueError("快照标识无效")
        name = f"images/{split}/{digest}.jpg"
        if hashlib.sha256((source / name).read_bytes()).hexdigest() != digest:
            raise ValueError("原图已变化")
        base.append(dict(row, file=name))
    groups = {r["group"] for r in base if r["split"] == "val"}
    if groups.intersection(r["group"] for r in train):
        raise ValueError("会话不能跨组")
    out = out.resolve()
    # Use the standard exporter so labels and checks stay identical.
    import tempfile
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        f = Path(tmp) / "base.json"
        write_json(f, base)
        snapshot([f], source, out, groups, names=SIGNAL_NAMES)
    manifest = read_json(out / "manifest.json")

    def get(row):
        with Image.open(out / "images/train" / (row["sha256"] + ".jpg")) as im:
            return im.convert("RGB")

    def scale(im):
        return min(im.width / 880, im.height / 495)

    def sample(kind, dst):
        row, box = rng.choice(targets[kind])
        source_im = get(row)
        rect = to_px(source_im, box)
        cut = source_im.crop(rect)
        if min(cut.size) < 5:
            raise ValueError("裁剪目标太小")
        return row, cut, scale(dst) / scale(source_im)

    added = Counter()
    for i in range(markers + dialogs):
        is_marker = i < markers
        bg = rng.choice(fields if is_marker else train)
        im = get(bg)
        parents = {bg["sha256"]}
        if is_marker:
            boxes = list(bg["boxes"])
            for _ in range(rng.randint(1, 3)):
                src, cut, ratio = sample("objective_marker", im)
                ratio *= rng.uniform(.89, 1.12)
                w, h = [max(6, round(n * ratio)) for n in cut.size]
                cut = cut.resize((w, h), Image.Resampling.BICUBIC)
                alpha = Image.new("L", (w, h))
                from PIL import ImageDraw
                ImageDraw.Draw(alpha).ellipse((0, 0, w-1, h-1), fill=255)
                alpha = alpha.filter(ImageFilter.GaussianBlur(min(w, h) / 13))
                for _ in range(20):
                    x = round(im.width / 2 + rng.uniform(-310, 310) * scale(im) - w/2)
                    y = round(im.height / 2 + rng.uniform(-200, 189) * scale(im) - h/2)
                    rect = (x, y, x+w, y+h)
                    if any(overlaps(to_px(im, b), rect) for b in boxes):
                        continue
                    im.paste(cut, (x, y), alpha)
                    parents.add(src["sha256"])
                    boxes.append(["objective_marker", *[p / n for p, n in zip(rect, im.size * 2)]])
                    break
        else:
            src, cut, ratio = sample("modal_dialog", im)
            ratio *= rng.uniform(.73, 1.06)
            w, h = [max(6, round(n * ratio)) for n in cut.size]
            im = ImageEnhance.Brightness(im.filter(ImageFilter.GaussianBlur(rng.uniform(4, 13)))).enhance(
                rng.uniform(.35, .92))
            im.paste(cut.resize((w, h), Image.Resampling.BICUBIC), ((im.width-w)//2, (im.height-h)//2))
            parents.add(src["sha256"])
            boxes = [["modal_dialog", (1-w/im.width)/2, (1-h/im.height)/2,
                      (1+w/im.width)/2, (1+h/im.height)/2]]
        payload = io.BytesIO()
        im.save(payload, "JPEG", quality=rng.randint(76, 92))
        digest = hashlib.sha256(payload.getvalue()).hexdigest()
        labels = [label(b, SIGNAL_NAMES) for b in boxes]
        with (out / "images/train" / (digest + ".jpg")).open("xb") as fp:
            fp.write(payload.getvalue())
        with (out / "labels/train" / (digest + ".txt")).open("x", encoding="ascii") as fp:
            fp.write("\n".join(labels))
        manifest["frames"].append(dict(file=f"images/train/{digest}.jpg", sha256=digest,
            split="train", group=bg["group"], boxes=boxes, derivedFrom=sorted(parents)))
        added.update(b[0] for b in boxes)
        added["frames"] += 1
    counts = Counter(manifest["counts"]["train"])
    counts.update(added)
    manifest["counts"]["train"] = counts
    manifest["augmentation"] = dict(seed=seed, marker_frames=markers, dialog_frames=dialogs)
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return dict(counts=manifest["counts"], added=added)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("source", type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--markers", type=int, default=80)
    ap.add_argument("--dialogs", type=int, default=24)
    ap.add_argument("--seed", type=int, default=17)
    args = ap.parse_args()
    print(json.dumps(augment(args.source, args.out, args.markers, args.dialogs, args.seed)))
