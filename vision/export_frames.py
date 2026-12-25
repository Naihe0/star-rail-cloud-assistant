"""One-way export of reviewed game screenshots. This file also works alone on the capture device."""
import argparse
from datetime import date
import hashlib
import io
import json
import os
from pathlib import Path
import re
import tempfile
import zipfile

from PIL import Image, ImageOps

KINDS = frozenset(("daily", "assignments", "supply", "stage", "battle", "reward",
                   "du", "currency", "event", "quest", "field", "guide"))
SESSION = r"\d{4}-\d{2}-\d{2}-(?:mac|windows|linux)"
HEX = r"[a-f0-9]{64}"
BUNDLE = re.compile(rf"({SESSION})-({HEX})\.zip")
MAX_FILES = 64
MAX_BATCH = 48 * 1024**2
MAX_JPEG = 3 * 1024**2
MAX_SIDE = 1600
BLOCKED = re.compile(
    r"qr(?:code)?|captcha|login|sign.?in|log.?in|passport|account|verification|verify[-_]?code|"
    r"auth|credential|cookie|password|payment|checkout|purchase|profile|roster|"
    r"扫码|二维码|验证码|登录|登入|异地|账号|账户|支付|充值|实名|密码|私聊|个人信息", re.I)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def check_session(session):
    if not isinstance(session, str) or not re.fullmatch(SESSION, session):
        raise ValueError("Expected YYYY-MM-DD-mac, YYYY-MM-DD-windows or YYYY-MM-DD-linux")
    date.fromisoformat(session[:10])
    return session


def frame_size(width, height):
    return 480 <= width <= MAX_SIDE and height >= 240 and 1.38 <= width / height <= 2.7


def uid_rect(width, height):
    # Cloud clients can put the HUD in the centered 16:9 viewport or across
    # the whole tab. Cover both lower-left locations, preserving the canvas.
    play_w = min(width, height * 16 / 9)
    play_h = min(height, width * 9 / 16)
    return (0, int((height + play_h) / 2 - play_h * .055),
            int((width - play_w) / 2 + play_w * .155) + 1, height)


def prepare(root, entry):
    if not isinstance(entry, dict) or set(entry) != {"path", "kind", "sha256"}:
        raise ValueError("Each reviewed frame needs path, kind and sha256")
    name, kind, expected = entry["path"], entry["kind"], entry["sha256"]
    if not isinstance(name, str) or not name or BLOCKED.search(name) or "\\" in name or ":" in name or \
            any(part in ("", ".", "..") or part.startswith(".") for part in name.split("/")):
        raise ValueError("Invalid or sensitive file name")
    if kind not in KINDS or not isinstance(expected, str) or not re.fullmatch(HEX, expected):
        raise ValueError("Invalid category or checksum")
    src = root / name
    if not src.resolve(strict=True).is_relative_to(root) or src.is_symlink() or \
            not src.is_file() or src.suffix.lower() not in (".jpg", ".jpeg", ".png", ".webp"):
        raise ValueError("Expected a local screenshot under the approved source")
    if src.stat().st_size > 24 * 1024**2:
        raise ValueError("Oversized screenshot")
    raw = src.read_bytes()
    if sha(raw) != expected:
        raise ValueError("Screenshot changed since review")
    with Image.open(io.BytesIO(raw)) as original:
        if original.format not in ("JPEG", "WEBP", "PNG") or original.width * original.height > 20_000_000 or \
                getattr(original, "n_frames", 1) != 1:
            raise ValueError("Unsupported source image")
        image = ImageOps.exif_transpose(original).convert("RGB")
    image.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
    if not frame_size(*image.size):
        raise ValueError("Expected a landscape game viewport")
    image.paste((0, 0, 0), uid_rect(*image.size))
    image.info.clear()
    buf = io.BytesIO()
    image.save(buf, "JPEG", quality=90, subsampling=0, optimize=True)
    data = buf.getvalue()
    if len(data) > MAX_JPEG:
        raise ValueError("Oversized normalized JPEG")
    return sha(data), kind, data


def write_bundle(folder, session, batch):
    # No path, original name, user identifier, timestamps or local labels.
    frames = [{"sha256": key, "kind": kind} for key, kind, _ in batch]
    manifest = {"version": 1, "session": session, "frames": frames}
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        archive.writestr(zipfile.ZipInfo("manifest.json"), json.dumps(manifest, separators=(",", ":")))
        for key, _, data in batch:
            archive.writestr(zipfile.ZipInfo(key + ".jpg"), data)
    payload = buf.getvalue()
    target = folder / f"{session}-{sha(payload)}.zip"
    if target.exists():
        if sha(target.read_bytes()) != sha(payload):
            raise ValueError("An existing transfer is incomplete")
        return target.name
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(dir=folder, suffix=".part", delete=False) as f:
            tmp = Path(f.name)
            f.write(payload)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, target)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)
    return target.name


def pack(root, folder, session, approved):
    root, folder = Path(root).resolve(strict=True), Path(folder).resolve(strict=True)
    check_session(session)
    if not root.is_dir() or not folder.is_dir() or root.is_relative_to(folder) or folder.is_relative_to(root):
        raise ValueError("Use separate capture and transfer directories")
    if not isinstance(approved, list) or not approved:
        raise ValueError("An explicit, nonempty list of reviewed frames is required")
    seen = set()
    for path in folder.glob(session + "-*.zip"):
        match = BUNDLE.fullmatch(path.name)
        if not match or path.is_symlink():
            continue
        if path.stat().st_size > MAX_BATCH + 65536 or sha(path.read_bytes()) != match[2]:
            raise ValueError("Incomplete prior batch. Wait for sync before retrying")
        with zipfile.ZipFile(path) as z:
            seen.update(n[:-4] for n in z.namelist() if re.fullmatch(HEX + r"\.jpg", n))
    batch, published, size, added = [], [], 0, 0
    for i, entry in enumerate(approved, 1):
        try:
            key, kind, data = prepare(root, entry)
        except (ValueError, TypeError, OSError) as e:
            raise ValueError(f"Review entry {i}: {e}") from e
        if key in seen:
            continue
        if len(batch) == MAX_FILES or size + len(data) > MAX_BATCH:
            published.append(write_bundle(folder, session, batch))
            batch, size = [], 0
        batch.append((key, kind, data))
        size += len(data)
        added += 1
        seen.add(key)
    if batch:
        published.append(write_bundle(folder, session, batch))
    return {"session": session, "reviewed": len(approved), "added": added,
            "duplicates": len(approved) - added, "batches": published}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--session", required=True)
    parser.add_argument("--approved", required=True, type=Path,
                        help="Private JSON list with path, kind, sha256 for each verified in-game frame.")
    args = parser.parse_args()
    approved = json.loads(args.approved.read_text(encoding="utf-8-sig"))
    print(json.dumps(pack(args.root, args.out, args.session, approved)))


if __name__ == "__main__":
    main()
