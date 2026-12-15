"""Offline session intake and repeatable local training. No game input or model serving."""
import argparse
from contextlib import contextmanager
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from uuid import uuid4

if __package__:
    from . import dataset
else:
    import dataset


HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DEFAULT_HOME = Path(os.environ.get("STAR_RAIL_VISION_HOME")
                    or (Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "StarRailVision"))
BASE_SHA = "0ebbc80d4a7680d14987a577cd21342b65ecfd94632bd9a8da63ae6417644ee1"


def session_id(raw):
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}(?:-[a-z0-9_-]{1,48})?", raw):
        raise ValueError(f"Invalid session: {raw!r}")
    return raw


def receipt_dirs(session):
    return [ROOT / ".local" / "receipts" / session, ROOT / "凭证" / session]


def seed(home, manifest=None):
    if manifest is None:
        manifest = ROOT / ".local/vision/annotations.json"
        if not manifest.is_file():
            return {"status": "no_local_seed", "seed_entries": 0}
    entries = json.loads(manifest.read_text(encoding="utf-8-sig"))
    for entry in entries:
        image = (ROOT / entry["image"]).resolve()
        session = session_id(entry["session"])
        if not any(image.is_relative_to(d.resolve()) for d in receipt_dirs(session)):
            raise ValueError(f"Unexpected seed image location: {image}")
        sample = dataset.collect(home / "data", image, session, "receipt")
        boxes = [[box["class"], *box["xywh"]] for box in entry["boxes"]]
        dataset.annotate(home / "data", sample["id"], boxes)
    return {"seed_entries": len(entries), **dataset.overview(home / "data")}


def ingest(home, session):
    new = 0
    files = 0
    sources = [(folder, "receipt") for folder in receipt_dirs(session)]
    sources.append((home / "incoming" / session, "observation"))
    for folder, source in sources:
        if not folder.is_dir():
            continue
        for image in sorted(folder.iterdir()):
            if image.is_file() and image.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}:
                files += 1
                new += int(dataset.collect(home / "data", image, session, source)["new"])
    return {"session": session, "examined": files, "new": new}


@contextmanager
def training_lock(home):
    # OS releases the lease if a training process or its parent terminates.
    lock = (home / "training.lock").open("a+b")
    try:
        if lock.tell() == 0:
            lock.write(b"0")
            lock.flush()
        lock.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as error:
        lock.close()
        raise RuntimeError("已有任务占用本地训练锁。") from error
    try:
        yield
    finally:
        lock.close()


def fit(args):
    home = args.home
    data = home / "data"
    if not (data / "index.sqlite").is_file():
        return {"status": "waiting_for_review", "reviewed": 0}
    previous_file = home / "last-completed.json"
    previous = json.loads(previous_file.read_text(encoding="utf-8")) if previous_file.exists() else {}
    rows = dataset.inventory(data)
    heldout = sorted(set(args.val_session or previous.get("val_sessions", [])))
    if not heldout:
        # A new installation can train after two separate, reviewed sessions.
        independent = sorted({r["sessions"][0] for r in rows if len(r["sessions"]) == 1 and r["boxes"]})
        if len(independent) < 2:
            return {"status": "waiting_for_two_positive_sessions", "positive_sessions": independent}
        heldout = independent[:1]
    if previous and heldout != previous["val_sessions"]:
        raise ValueError("要更换留出会话，请在新的 --home 下建立独立实验。")
    trainable = {r["id"]: r["version"] for r in rows if r["version"] and not set(heldout).intersection(r["sessions"])}
    changes = sum(previous.get("training_reviews", {}).get(k) != v for k, v in trainable.items())
    if not args.force and changes < args.min_new:
        return {"status": "waiting_for_review", "changed_train_images": changes,
                "min_new": args.min_new, "pending": sum(r["boxes"] is None for r in rows)}
    val_samples = [r for r in rows if set(r["sessions"]) <= set(heldout) and r["boxes"]]
    if not val_samples or not any(r["boxes"] for r in rows if r["id"] in trainable):
        return {"status": "waiting_for_positive_in_both_splits", "val_sessions": heldout}

    run_id = datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + uuid4().hex[:6]
    snapshot = home / "snapshots" / run_id
    output = home / "runs" / run_id
    manifest = dataset.export_dataset(data, snapshot, heldout)
    weights = args.weights or (home / "base/yolo11n.pt")
    command = [sys.executable, str(HERE / "train.py"), "--data", str(snapshot / "data.yaml"),
               "--output", str(output), "--epochs", str(args.epochs), "--imgsz", str(args.imgsz),
               "--batch", str(args.batch), "--device", args.device, "--workers", "0", "--seed", "17"]
    if args.weights or weights.is_file():
        if not weights.is_file():
            raise ValueError(f"指定的本地权重不存在：{weights}")
        if not args.weights and hashlib.sha256(weights.read_bytes()).hexdigest() != BASE_SHA:
            raise ValueError("初始权重校验不一致。")
        command += ["--weights", str(weights)]
    subprocess.run(command, check=True)
    report = output / "validation_report.json"
    checkpoint = output / "weights/best.pt"
    if not checkpoint.is_file() or not report.is_file():
        raise RuntimeError("本次训练缺少检查点或验证报告。")
    json.loads(report.read_text(encoding="utf-8"))
    # Use the immutable snapshot, not a second read of a potentially growing queue.
    versions = {s["id"]: s["review"] for s in manifest["samples"] if s["split"] == "train"}
    for excluded in manifest["excluded"]:
        if excluded["id"] in trainable:
            versions[excluded["id"]] = trainable[excluded["id"]]
    state = {"run_id": run_id, "val_sessions": heldout, "training_reviews": versions,
             "snapshot": str(snapshot), "weights": str(checkpoint), "report": str(report)}
    temp = previous_file.with_suffix(".tmp")
    temp.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(temp, previous_file)
    return {"status": "trained", "counts": manifest["counts"], **{k:v for k,v in state.items() if k != "training_reviews"}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["seed", "collect", "after-task", "fit", "status"])
    parser.add_argument("--home", type=Path, default=DEFAULT_HOME)
    parser.add_argument("--session", type=session_id, default=datetime.now().strftime("%Y-%m-%d"))
    parser.add_argument("--seed-file", type=Path, help="Local seed manifest for the seed action.")
    parser.add_argument("--val-session", action="append", type=session_id)
    parser.add_argument("--min-new", type=int, default=8)
    parser.add_argument("--epochs", type=int, default=45)
    parser.add_argument("--imgsz", type=int, default=768)
    parser.add_argument("--batch", type=int, default=2)
    parser.add_argument("--device", default="auto")
    parser.add_argument("--weights", type=Path)
    parser.add_argument("--force", action="store_true", help="Train a fresh experiment even with no new labels.")
    args = parser.parse_args()
    if min(args.min_new, args.epochs, args.imgsz, args.batch) < 1:
        parser.error("Counts and sizes must be positive.")
    args.home = args.home.resolve()
    args.home.mkdir(parents=True, exist_ok=True)
    if args.action == "seed":
        result = seed(args.home, args.seed_file)
    elif args.action == "status":
        index = args.home / "data/index.sqlite"
        result = dataset.overview(index.parent) if index.exists() else {"samples": 0, "pending": 0}
    else:
        result = {}
        if args.action in {"collect", "after-task"}:
            result["intake"] = ingest(args.home, args.session)
        if args.action in {"fit", "after-task"}:
            with training_lock(args.home):
                result.update(fit(args))
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
