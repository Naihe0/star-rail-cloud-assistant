"""Verify completed transfer batches and add unlabelled samples to the local review queue."""
import argparse
from collections import Counter
from contextlib import closing
import io
import json
from pathlib import Path
import re
import sqlite3
import zipfile

from PIL import Image

if __package__:
    from . import dataset, export_frames as fmt, task
else:
    import dataset
    import export_frames as fmt
    import task


# Accept only the narrow, uncompressed exchange format. Never extract paths,
# execute transferred files, or import labels from the sending device.
def verify_jpeg(payload):
    if not payload.startswith(b"\xff\xd8\xff\xe0") or not payload.endswith(b"\xff\xd9"):
        raise ValueError("Expected a JFIF image")
    with Image.open(io.BytesIO(payload)) as image:
        if (image.format != "JPEG" or image.mode != "RGB" or not fmt.frame_size(*image.size)
                or getattr(image, "n_frames", 1) != 1):
            raise ValueError("Unexpected image size or format")
        if [tag for tag, _ in image.applist] != ["APP0"] or "comment" in image.info:
            raise ValueError("Unexpected image metadata")
        image.load()
        x0, y0, x1, y1 = fmt.uid_rect(*image.size)
        # Ignore the edge of the mask, where JPEG blocks can mix colors.
        if image.crop((x0, y0 + 7, x1 - 7, y1)).convert("L").getextrema()[1] > 12:
            raise ValueError("Missing lower-left privacy mask")
        return image.size


def read_bundle(path):
    match = fmt.BUNDLE.fullmatch(path.name)
    if not match or path.is_symlink() or not path.is_file() or path.stat().st_size > fmt.MAX_BATCH + 65536:
        raise ValueError("Unexpected transfer file")
    session = fmt.check_session(match[1])
    raw = path.read_bytes()
    if fmt.sha(raw) != match[2]:
        raise ValueError("Incomplete or changed transfer")
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        parts = archive.infolist()
        if not 2 <= len(parts) <= 1 + fmt.MAX_FILES or parts[0].filename != "manifest.json":
            raise ValueError("Unexpected batch structure")
        if (archive.comment or parts[0].file_size > 16384 or
                any(p.compress_type != zipfile.ZIP_STORED or p.flag_bits or p.file_size != p.compress_size
                    or p.comment or p.extra or p.file_size > fmt.MAX_JPEG for p in parts)):
            raise ValueError("Unexpected archive metadata or compression")
        manifest = json.loads(archive.read(parts[0]).decode("ascii"))
        if (not isinstance(manifest, dict) or set(manifest) != {"version", "session", "frames"}
                or manifest["version"] != 1 or manifest["session"] != session
                or not isinstance(manifest["frames"], list) or len(manifest["frames"]) != len(parts) - 1):
            raise ValueError("Invalid transfer manifest")
        frames, seen = [], set()
        for entry, info in zip(manifest["frames"], parts[1:]):
            if not isinstance(entry, dict) or set(entry) != {"sha256", "kind"}:
                raise ValueError("Unexpected manifest fields")
            key, kind = entry["sha256"], entry["kind"]
            if (not isinstance(key, str) or not re.fullmatch(fmt.HEX, key) or key in seen
                    or not isinstance(kind, str) or kind not in fmt.KINDS or info.filename != key + ".jpg"):
                raise ValueError("Incorrect or duplicate member")
            payload = archive.read(info)
            if fmt.sha(payload) != key:
                raise ValueError("Frame checksum failed")
            frames.append((payload, verify_jpeg(payload), kind))
            seen.add(key)
    return frames


def known_batches(data):
    if not (data / "index.sqlite").is_file():
        return set()
    with closing(dataset.database(data)) as db:
        table = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='frame_transfers'").fetchone()
        return {row[0] for row in db.execute("SELECT digest FROM frame_transfers")} if table else set()


def commit_batch(data, session, digest, frames):
    with closing(dataset.database(data, create=True)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("""CREATE TABLE IF NOT EXISTS frame_transfers (
            digest TEXT PRIMARY KEY, session TEXT NOT NULL, frames INTEGER NOT NULL)""")
        inserted = db.execute("INSERT OR IGNORE INTO frame_transfers VALUES(?,?,?)",
                              (digest, session, len(frames))).rowcount
        if not inserted:
            return None
        return sum(dataset._store_jpeg(db, data, payload, size, session, "exchange/" + kind)["new"]
                   for payload, size, kind in frames)


def receive(folder, home, *, device="mac", session=None, check=False):
    folder, home = Path(folder).resolve(strict=True), Path(home).resolve()
    if not folder.is_dir() or folder.is_relative_to(home) or home.is_relative_to(folder):
        raise ValueError("A separate, existing transfer folder is required")
    if device not in {"mac", "windows", "linux"}:
        raise ValueError("Unknown source device")
    if session and not fmt.check_session(session).endswith("-" + device):
        raise ValueError("Device and session disagree")
    data = home / "data"
    known = set() if check else known_batches(data)
    result = {"mode": "check" if check else "merge", "batches": 0, "previously_merged": 0,
              "frames": 0, "new": 0, "duplicates": 0, "sessions": Counter(), "sources": Counter(),
              "rejected": []}
    for path in sorted(folder.glob("*.zip")):
        match = fmt.BUNDLE.fullmatch(path.name)
        if not match or not match[1].endswith("-" + device) or session and match[1] != session:
            continue
        day, digest = match.groups()
        if digest in known:
            result["previously_merged"] += 1
            continue
        try:
            frames = read_bundle(path)
        except (OSError, ValueError, zipfile.BadZipFile, EOFError, Image.DecompressionBombError) as exc:
            result["rejected"].append({"batch": path.name, "error": str(exc)[:140]})
            continue
        if not check:
            added = commit_batch(data, day, digest, frames)
            if added is None:
                result["previously_merged"] += 1
                continue
            result["new"] += added
            result["duplicates"] += len(frames) - added
        result["batches"] += 1
        result["sessions"][day] += len(frames)
        result["sources"].update(kind for _, _, kind in frames)
        result["frames"] += len(frames)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--from-dir", type=Path, required=True)
    parser.add_argument("--home", type=Path, default=task.DEFAULT_HOME)
    parser.add_argument("--device", choices=["mac", "windows", "linux"], default="mac")
    parser.add_argument("--session", type=fmt.check_session)
    parser.add_argument("--check", action="store_true", help="Verify every selected batch without changing the dataset.")
    args = parser.parse_args()
    result = receive(args.from_dir, args.home, device=args.device, session=args.session, check=args.check)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if result["rejected"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
