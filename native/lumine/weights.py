"""Fetch only pinned safetensors, tokenizer and configuration. No game data is sent."""
import argparse
import hashlib
import http.client
import json
from pathlib import Path
import shutil
import time
import urllib.request
import urllib.error

HERE = Path(__file__).resolve().parent
SPEC = json.loads((HERE / "model.json").read_text(encoding="utf-8"))


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def check(path, size, sha):
    if path.is_symlink() or not path.is_file() or path.stat().st_size != size or digest(path) != sha:
        raise ValueError(f"File missing or digest mismatch: {path.name}")


def fetch(folder, name, size, sha):
    path = folder / name
    if path.exists():
        check(path, size, sha)
        return
    partial = path.with_suffix(path.suffix + ".part")
    if partial.is_symlink():
        raise ValueError("Refusing linked download")
    attempts = 0
    while True:
        offset = partial.stat().st_size if partial.exists() else 0
        if offset > size:
            raise ValueError("Unexpected partial file size")
        if offset == size:
            break
        url = f"https://huggingface.co/{SPEC['repository']}/resolve/{SPEC['revision']}/{name}"
        end = min(size, offset + 64 * 2**20) - 1
        ranged = offset > 0 or end + 1 < size
        headers = {"Range": f"bytes={offset}-{end}"} if ranged else {}
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=35) as response:
                if not response.geturl().startswith("https://"):
                    raise ValueError("HTTPS required")
                if ranged and (response.status != 206 or response.headers.get("Content-Range") !=
                               f"bytes {offset}-{end}/{size}"):
                    raise ValueError("Resume rejected by file server")
                with partial.open("ab") as out:
                    if out.tell() != offset:
                        raise ValueError("File changed during download")
                    while block := response.read(2**20):
                        if out.tell() + len(block) > end + 1:
                            raise ValueError("Unexpected download size")
                        out.write(block)
            if partial.stat().st_size != end + 1:
                raise OSError("Incomplete range")
            attempts = 0
        except (OSError, http.client.HTTPException, urllib.error.URLError) as err:
            if attempts == 5:
                raise
            print(f"Retry {name} at {offset}: {type(err).__name__}", flush=True)
            time.sleep(2**attempts)
            attempts += 1
    check(partial, size, sha)
    partial.rename(path)


def verify(folder):
    for name, (size, sha) in SPEC["files"].items():
        check(folder / name, size, sha)


def remaining_bytes(folder):
    """Count only the missing ranges, including a previous interrupted shard."""
    total = 0
    for name, (size, _) in SPEC["files"].items():
        path = folder / name
        if path.exists():
            continue  # fetch() verifies existing files before using them.
        partial = path.with_suffix(path.suffix + ".part")
        if partial.is_symlink() or (partial.exists() and not partial.is_file()):
            raise ValueError("Invalid partial file")
        done = partial.stat().st_size if partial.exists() else 0
        if done > size:
            raise ValueError("Unexpected partial file size")
        total += size - done
    return total


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--download", action="store_true", help="explicitly retrieve missing files")
    args = parser.parse_args()
    folder = args.directory.resolve()
    if args.download:
        folder.mkdir(parents=True, exist_ok=True)
        missing = remaining_bytes(folder)
        if missing and shutil.disk_usage(folder).free < missing + 2**30:
            raise ValueError("Not enough space for the pinned model")
    for name, (size, sha) in SPEC["files"].items():
        if args.download:
            fetch(folder, name, size, sha)
        else:
            check(folder / name, size, sha)
        print("verified", name, size, flush=True)


if __name__ == "__main__":
    main()
