"""Collect, review and split local screenshots for YOLO. Coordinates are cx, cy, w, h in [0,1]."""
import argparse
from contextlib import closing
import hashlib
import io
import json
import math
import os
from pathlib import Path
import shutil
import sqlite3
import tempfile

from PIL import Image, ImageChops, ImageOps, ImageStat


CLASSES = Path(__file__).with_name("classes.txt")
MAX_SIDE = 1600


def class_names():
    names = CLASSES.read_text(encoding="utf-8").splitlines()
    if not names or not all(name.strip() == name and name for name in names) or len(set(names)) != len(names):
        raise ValueError("Class names must be unique and nonempty.")
    return names


def database(data, *, create=False):
    data = Path(data)
    db_path = data / "index.sqlite"
    if create:
        data.mkdir(parents=True, exist_ok=True)
    elif not db_path.is_file():
        raise ValueError(f"Dataset index not found: {db_path}")
    db = sqlite3.connect(db_path, timeout=30)
    db.row_factory = sqlite3.Row
    try:
        db.execute("PRAGMA foreign_keys=ON")
        if create:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS samples (
                    id TEXT PRIMARY KEY, width INTEGER NOT NULL, height INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS sightings (
                    id TEXT REFERENCES samples(id), session TEXT NOT NULL, source TEXT NOT NULL,
                    PRIMARY KEY(id, session, source)
                );
                CREATE TABLE IF NOT EXISTS reviews (
                    id TEXT REFERENCES samples(id), version INTEGER NOT NULL, boxes TEXT NOT NULL,
                    PRIMARY KEY(id, version)
                );
            """)
        # A reviewed negative certifies only the classes the reviewer looked for.
        # Pin the taxonomy so expanding it cannot silently relabel old negatives.
        with db:
            db.execute("CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            names = json.dumps(class_names())
            db.execute("INSERT OR IGNORE INTO metadata VALUES('classes',?)", (names,))
            if db.execute("SELECT value FROM metadata WHERE key='classes'").fetchone()[0] != names:
                raise ValueError("The class list changed. Create a new dataset and review every image for the new classes.")
        return db
    except BaseException:
        db.close()
        raise


def image_path(data, sample_id):
    return Path(data) / "samples" / sample_id / "image.jpg"


def tag(value):
    if not isinstance(value, str) or not value.strip() or len(value) > 180 or not value.isprintable():
        raise ValueError("A short, printable session or source label is required.")
    return value.strip()


def collect(data: Path, image: Path, session: str, source: str = "manual") -> dict:
    session, source = tag(session), tag(source)
    with Image.open(image) as original:
        if getattr(original, "n_frames", 1) != 1:
            raise ValueError("Provide a single screenshot, not an animation.")
        pixels = ImageOps.exif_transpose(original).convert("RGB")
        pixels.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
        pixels.info.clear()
        encoded = io.BytesIO()
        pixels.save(encoded, "JPEG", quality=90, subsampling=0, optimize=True)
    with closing(database(data, create=True)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        return _store_jpeg(db, data, encoded.getvalue(), pixels.size, session, source)


def _store_jpeg(db, data, payload, size, session, source):
    """Store a validated canonical JPEG inside the caller's transaction."""
    sample_id = hashlib.sha256(payload).hexdigest()
    dest = image_path(data, sample_id)
    found = db.execute("SELECT 1 FROM samples WHERE id=?", (sample_id,)).fetchone()
    dest.parent.mkdir(parents=True, exist_ok=True)
    if not dest.is_file():
        tmp = None
        try:
            with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False) as temporary:
                tmp = Path(temporary.name)
                temporary.write(payload)
            os.replace(tmp, dest)
        finally:
            if tmp:
                tmp.unlink(missing_ok=True)
    elif hashlib.sha256(dest.read_bytes()).hexdigest() != sample_id:
        raise ValueError(f"Stored image checksum mismatch: {sample_id}")
    db.execute("INSERT OR IGNORE INTO samples VALUES(?,?,?)", (sample_id, *size))
    db.execute("INSERT OR IGNORE INTO sightings VALUES(?,?,?)", (sample_id, session, source))
    return {"id": sample_id, "width": size[0], "height": size[1],
            "path": str(dest.resolve()), "new": not bool(found)}


def normalize_boxes(boxes, names):
    if not isinstance(boxes, list):
        raise ValueError("Boxes must be a JSON list. An explicit [] marks a reviewed negative.")
    result = []
    for box in boxes:
        if not isinstance(box, (list, tuple)) or len(box) != 5 or box[0] not in names:
            raise ValueError(f"Expected [className, cx, cy, w, h] with a known class: {names}")
        _, cx, cy, width, height = box
        if any(type(n) not in (int, float) or not math.isfinite(n) for n in box[1:]):
            raise ValueError("Box coordinates must be finite numbers.")
        if (width <= 0 or height <= 0 or cx - width / 2 < -1e-9 or cx + width / 2 > 1 + 1e-9
                or cy - height / 2 < -1e-9 or cy + height / 2 > 1 + 1e-9):
            raise ValueError("Box has zero area or leaves the image.")
        row = [box[0], float(cx), float(cy), float(width), float(height)]
        if row in result:
            raise ValueError("Duplicate box in one image.")
        result.append(row)
    return sorted(result)


def annotate(data: Path, sample_id: str, boxes: list, *, replace=False) -> dict:
    boxes = normalize_boxes(boxes, class_names())
    with closing(database(data)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        if not db.execute("SELECT 1 FROM samples WHERE id=?", (sample_id,)).fetchone():
            raise ValueError(f"Unknown sample ID: {sample_id}")
        last = db.execute("SELECT version, boxes FROM reviews WHERE id=? ORDER BY version DESC LIMIT 1",
                          (sample_id,)).fetchone()
        if last and json.loads(last["boxes"]) == boxes:
            return {"id": sample_id, "review": last["version"], "boxes": len(boxes)}
        if last and not replace:
            raise ValueError("Already reviewed with different boxes. Use --replace for a reviewed correction.")
        version = last["version"] + 1 if last else 1
        db.execute("INSERT INTO reviews VALUES(?,?,?)", (sample_id, version, json.dumps(boxes)))
    return {"id": sample_id, "review": version, "boxes": len(boxes)}


def records(db):
    rows = db.execute("""
        SELECT s.*, r.version, r.boxes FROM samples s
        LEFT JOIN reviews r ON r.id=s.id AND r.version=(SELECT MAX(version) FROM reviews WHERE id=s.id)
        ORDER BY s.id
    """)
    result = {row["id"]: dict(row) for row in rows}
    for row in result.values():
        row["sessions"] = []
        row["boxes"] = json.loads(row["boxes"]) if row["boxes"] is not None else None
    for image_id, session in db.execute("SELECT DISTINCT id,session FROM sightings ORDER BY id,session"):
        result[image_id]["sessions"].append(session)
    return list(result.values())


def inventory(data):
    """Return one consistent read of reviewed and pending samples, sorted by digest."""
    with closing(database(data)) as db:
        db.execute("BEGIN")
        return records(db)


def overview(data, pending=False, limit=100):
    items = inventory(data)
    queue = [row for row in items if row["boxes"] is None]
    if pending:
        if limit < 1:
            raise ValueError("--limit must be positive.")
        return {"pending": len(queue), "items": [
            {"id": row["id"], "width": row["width"], "height": row["height"],
             "sessions": row["sessions"], "path": str(image_path(data, row["id"]).resolve())}
            for row in queue[:limit]]}
    return {"samples": len(items), "pending": len(queue), "positive": sum(bool(r["boxes"]) for r in items),
            "negative": sum(r["boxes"] == [] for r in items),
            "sessions": sorted({s for r in items for s in r["sessions"]}), "classes": class_names()}


def signature(data, row):
    raw = image_path(data, row["id"]).read_bytes()
    if hashlib.sha256(raw).hexdigest() != row["id"]:
        raise ValueError(f"Image checksum failed: {row['id']}")
    with Image.open(io.BytesIO(raw)) as image:
        if image.size != (row["width"], row["height"]):
            raise ValueError(f"Unexpected image dimensions: {row['id']}")
        thumb = image.convert("RGB").resize((32, 18), Image.Resampling.BILINEAR)
        tiny = thumb.convert("L").resize((9, 8), Image.Resampling.BILINEAR).tobytes()
    dhash = sum((tiny[i] > tiny[i+1]) << (i - i//9)
                for i in range(71) if i % 9 < 8)
    return (row["width"] / row["height"], dhash, thumb)


def similar(left, right):
    aspect, dhash, thumb = left
    if abs(aspect - right[0]) > 0.025 or (dhash ^ right[1]).bit_count() > 4:
        return False
    diff = ImageStat.Stat(ImageChops.difference(thumb, right[2]))
    return sum(diff.mean) / 3 <= 2.0


def export_dataset(data: Path, out: Path, val_sessions: list[str]) -> dict:
    data, out = Path(data), Path(out).resolve()
    heldout = set(map(tag, val_sessions))
    if not heldout:
        raise ValueError("Choose at least one independent --val-session.")
    if out.exists():
        raise ValueError(f"Choose a new snapshot directory: {out}")
    all_items = inventory(data)
    reviewed = [r for r in all_items if r["version"] is not None]
    unknown = heldout - {s for r in reviewed for s in r["sessions"]}
    if unknown:
        raise ValueError(f"Validation sessions with no reviewed samples: {sorted(unknown)}")

    split = {"train": [], "val": []}
    excluded = []
    for row in reviewed:
        sessions = set(row["sessions"])
        if sessions & heldout and sessions - heldout:
            excluded.append({"id": row["id"], "reason": "identical_across_sessions", "sessions": row["sessions"]})
        else:
            split["val" if sessions <= heldout else "train"].append(row)

    heldout_hashes = [(r["id"], signature(data, r)) for r in split["val"]]
    remaining = []
    for row in split["train"]:
        candidate = signature(data, row)
        match = next((key for key, value in heldout_hashes if similar(candidate, value)), None)
        if match:
            excluded.append({"id": row["id"], "reason": "near_duplicate_of_validation", "val_id": match})
        else:
            remaining.append(row)
    split["train"] = remaining
    names = class_names()
    counts = {}
    for part, rows in split.items():
        if not any(r["boxes"] for r in rows):
            raise ValueError(f"{part} needs at least one reviewed positive after exclusions: {excluded}")
        counts[part] = {"images": len(rows), "negatives": sum(not r["boxes"] for r in rows),
                        "boxes": sum(len(r["boxes"]) for r in rows)}
    manifest = {"format": 1, "classes": names, "val_sessions": sorted(heldout), "counts": counts,
                "pending_excluded": len(all_items) - len(reviewed), "excluded": excluded, "samples": []}
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        stage = Path(tmp) / "snapshot"
        for part, rows in split.items():
            image_dir, label_dir = stage / "images" / part, stage / "labels" / part
            image_dir.mkdir(parents=True)
            label_dir.mkdir(parents=True)
            for row in rows:
                sample_id = row["id"]
                boxes = normalize_boxes(row["boxes"], names)
                shutil.copyfile(image_path(data, sample_id), image_dir / f"{sample_id}.jpg")
                labels = "".join(str(names.index(box[0])) + " " + " ".join(format(n, ".12g") for n in box[1:])
                                 + "\n" for box in boxes)
                (label_dir / f"{sample_id}.txt").write_text(labels, encoding="utf-8")
                manifest["samples"].append({"id": sample_id, "split": part, "sessions": row["sessions"],
                                            "review": row["version"], "box_count": len(boxes)})
        yaml = {"path": out.as_posix(), "train": "images/train", "val": "images/val", "names": names}
        (stage / "data.yaml").write_text(json.dumps(yaml, ensure_ascii=False, indent=2), encoding="utf-8")
        (stage / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        stage.rename(out)
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="cmd", required=True)
    for cmd in ["collect", "annotate", "pending", "status", "export"]:
        current = commands.add_parser(cmd)
        current.add_argument("--data", type=Path, required=True)
        if cmd == "collect":
            current.add_argument("--image", type=Path, required=True)
            current.add_argument("--session", required=True)
            current.add_argument("--source", default="manual")
        if cmd == "annotate":
            current.add_argument("--id", required=True)
            inputs = current.add_mutually_exclusive_group(required=True)
            inputs.add_argument("--boxes")
            inputs.add_argument("--boxes-file", type=Path)
            current.add_argument("--replace", action="store_true")
        if cmd == "pending":
            current.add_argument("--limit", type=int, default=100)
        if cmd == "export":
            current.add_argument("--out", type=Path, required=True)
            current.add_argument("--val-session", action="append", required=True)
    args = parser.parse_args()
    try:
        if args.cmd == "collect":
            result = collect(args.data, args.image, args.session, args.source)
        elif args.cmd == "annotate":
            payload = args.boxes_file.read_text(encoding="utf-8-sig") if args.boxes_file else args.boxes
            result = annotate(args.data, args.id, json.loads(payload), replace=args.replace)
        elif args.cmd == "export":
            manifest = export_dataset(args.data, args.out, args.val_session)
            result = {"out": str(args.out.resolve()), "counts": manifest["counts"], "excluded": manifest["excluded"]}
        else:
            result = overview(args.data, args.cmd == "pending", getattr(args, "limit", 100))
    except (ValueError, OSError, sqlite3.Error) as exc:
        parser.exit(2, f"{exc}\n")
    # ASCII-escaped JSON keeps subprocess pipes interoperable on Windows code pages.
    print(json.dumps(result, ensure_ascii=True))


if __name__ == "__main__":
    main()
