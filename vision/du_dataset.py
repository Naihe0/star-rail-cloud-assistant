"""Build an isolated DU detector snapshot from reviewed viewport boxes."""
from collections import Counter
from pathlib import Path
import argparse
import hashlib
import json
import math

NAMES = ["door", "enemy", "chest", "entity"]


def label(box, names=NAMES):
    name, x1, y1, x2, y2 = box
    if not all(type(v) in (int, float) and math.isfinite(v) for v in box[1:]) or not (
            0 <= x1 < x2 <= 1 and 0 <= y1 < y2 <= 1):
        raise ValueError("需要归一化的非空目标框")
    return f"{names.index(name)} {(x1+x2)/2:.8f} {(y1+y2)/2:.8f} {x2-x1:.8f} {y2-y1:.8f}"


def snapshot(files, root, output, held, *, names=NAMES):
    from PIL import Image, ImageOps
    import io
    import numpy as np
    import yaml
    root = root.resolve(strict=True)
    items, seen, groups, rejected = [], set(), set(), []
    for file in files:
        for row in json.loads(file.read_text(encoding="utf-8-sig")):
            group = row["group"]
            if (not isinstance(group, str) or not group or not isinstance(row["boxes"], list) or
                    row.get("reviewed", True) is not True or "review_classes" in row or
                    ("source_sha256" in row and row.get("reviewed") is not True)):
                raise ValueError("请逐行核对场景和框")
            groups.add(group)
            labels = [label(b, names) for b in row["boxes"]]
            image = (root / row["file"]).resolve(strict=True)
            if not image.is_relative_to(root):
                raise ValueError("图片应位于样本目录下")
            raw = image.read_bytes()
            digest = hashlib.sha256(raw).hexdigest()
            if row.get("source_sha256", digest) != digest:
                raise ValueError("已审核的图片已变化")
            with Image.open(io.BytesIO(raw)) as im:
                if im.format != "JPEG" or im.width * im.height > 16_000_000 or not 1.25 <= im.width / im.height <= 3:
                    raise ValueError("请使用横向 JPEG 整帧")
                thumb = np.array(ImageOps.fit(im.convert("RGB"), (64, 36)), dtype=np.int16)
            items.append((group in held, row, image, digest, labels, thumb))
    if not held or not held <= groups:
        raise ValueError(f"验证场景无效，可用场景 {sorted(groups)}")
    accepted, counts, val = [], {"train": Counter(), "val": Counter()}, []
    for is_val, row, image, digest, labels, thumb in sorted(items, key=lambda v: not v[0]):
        if digest in seen or (not is_val and any(np.abs(thumb - other).mean() < 4 for other in val)):
            rejected.append(row["file"])
            continue
        if is_val:
            val.append(thumb)
        seen.add(digest)
        split = "val" if is_val else "train"
        counts[split]["frames"] += 1
        counts[split].update(b[0] for b in row["boxes"])
        accepted.append((split, row, image, digest, labels))
    if not all(counts["train"][k] for k in names) or not any(counts["val"][k] for k in names):
        raise ValueError(f"训练需覆盖全部类别，验证需包含正例 {counts}")
    output.mkdir(parents=True, exist_ok=False)
    for kind in ["images", "labels"]:
        for split in counts:
            (output / kind / split).mkdir(parents=True)
    manifest = []
    for split, row, image, digest, labels in accepted:
        raw = image.read_bytes()
        if hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError("导出过程中图片发生变化")
        (output / "images" / split / (digest + ".jpg")).write_bytes(raw)
        (output / "labels" / split / (digest + ".txt")).write_text("\n".join(labels), encoding="ascii")
        manifest.append(dict(row, split=split, sha256=digest))
    (output / "data.yaml").write_text(yaml.safe_dump(dict(path=output.resolve().as_posix(),
        train="images/train", val="images/val", names=names)), encoding="utf-8")
    (output / "manifest.json").write_text(json.dumps(dict(counts=counts, frames=manifest, excluded=rejected),
        ensure_ascii=False, indent=2), encoding="utf-8")
    return dict(counts=counts, excluded=len(rejected))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("files", nargs="+", type=Path)
    p.add_argument("--root", type=Path, default=Path.cwd())
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--val", action="append", required=True)
    a = p.parse_args()
    print(json.dumps(snapshot(a.files, a.root, a.out, set(a.val))))
