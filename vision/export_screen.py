"""Export a verified screens.py run for local, read-only JavaScript inference."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import struct
import tempfile
import zipfile

from screens import CLASSES


# SRVIEW01 is tied to the current feature extractor and class vocabulary.
# The fixed header is followed by two row-major float32 matrices and a SHA256
# of the header + matrices. No source paths, image IDs or predictions travel.
HEADER = struct.Struct("<8sII32s32s20s")
FEATURES = 3312
MAX_ROWS = 4096
MAX_BYTES = 64 << 20
CLASS_HASH = hashlib.sha256(json.dumps(CLASSES, sort_keys=True, separators=(",", ":")).encode()).digest()


def _read_array(archive, name, shape, dtype):
    """Check the exact uncompressed size before interpreting the NPY member."""
    import numpy as np
    item = archive.getinfo(name + ".npy")
    length = int(np.prod(shape)) * np.dtype(dtype).itemsize
    if not length < item.file_size <= length + 10_000:
        raise ValueError(f"{name} 的大小不符合预期。")
    payload = archive.read(item)
    stream = io.BytesIO(payload)
    # screens.train emits small NPY v1 headers. Never unpickle an object array
    # or allocate from dimensions given in an unchecked archive.
    if np.lib.format.read_magic(stream) != (1, 0):
        raise ValueError("请使用 screens.py 生成的模型。")
    dims, fortran, kind = np.lib.format.read_array_header_1_0(stream)
    if dims != shape or fortran or kind != np.dtype(dtype) or stream.tell() + length != len(payload):
        raise ValueError(f"{name} 的形状、数据类型或排列不符合预期。")
    return np.frombuffer(payload, dtype=dtype, offset=stream.tell()).reshape(shape)


def export_screen(report: Path, out: Path, *, replace=False):
    import numpy as np
    model = report.with_name("model.npz")
    if out.resolve() in (model.resolve(), report.resolve()):
        raise ValueError("导出路径不能覆盖来源文件。")
    if out.exists() and not replace:
        raise FileExistsError("推理包已存在。确认更换模型时传入 --replace。")
    if report.stat().st_size > MAX_BYTES or model.stat().st_size > MAX_BYTES:
        raise ValueError("分类实验文件超过容量限制。")
    run = json.loads(report.read_text(encoding="utf-8-sig"))
    source = model.read_bytes()
    fingerprint = hashlib.sha256(source).digest()
    if run.get("classes") != CLASSES or run.get("sha256") != fingerprint.hex():
        raise ValueError("分类实验的类别或权重校验失败。")
    rows = run["stats"]["train"]
    if type(rows) is not int or not 2 <= rows <= MAX_ROWS:
        raise ValueError("训练样本数超出支持范围。")
    train = run["train"]
    if not isinstance(train, list) or len(train) != rows or any(r["truth"] not in CLASSES for r in train):
        raise ValueError("训练标签数量或类别无效。")
    expected = sorted({r["truth"] for r in train})
    columns = len(expected)
    if not 2 <= columns <= len(CLASSES):
        raise ValueError("训练类别不足。")
    with zipfile.ZipFile(io.BytesIO(source)) as archive:
        if sorted(archive.namelist()) != ["codes.npy", "refs.npy", "weights.npy"]:
            raise ValueError("分类模型的数组清单异常。")
        codes = _read_array(archive, "codes", (columns,), "<U1")
        if codes.tolist() != expected:
            raise ValueError("训练类别与模型输出列不匹配。")
        refs = _read_array(archive, "refs", (rows, FEATURES), "<f4")
        weights = _read_array(archive, "weights", (rows, columns), "<f4")
    if (not np.isfinite(refs).all() or np.max(np.abs(refs)) > 1.001 or
            np.max(np.sum(refs * refs, axis=1)) > 1.001 or not np.isfinite(weights).all() or
            np.max(np.abs(weights)) > 10.01 * rows ** .5):
        raise ValueError("特征或权重出现非有限值或超出模型范围。")

    header = HEADER.pack(b"SRVIEW01", rows, columns, fingerprint, CLASS_HASH, "".join(expected).encode("ascii"))
    out.parent.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256()
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(dir=out.parent, delete=False) as f:
            tmp = Path(f.name)
            for block in (header, memoryview(refs).cast("B"), memoryview(weights).cast("B")):
                digest.update(block)
                f.write(block)
            f.write(digest.digest())
            f.flush()
            os.fsync(f.fileno())
        # No-clobber publication must also hold if another exporter won a race.
        if replace:
            os.replace(tmp, out)
        elif os.name == "nt":
            os.rename(tmp, out)
        else:
            os.link(tmp, out)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)
    return {"modelId": fingerprint.hex(), "rows": rows, "columns": columns, "bytes": out.stat().st_size}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--replace", action="store_true")
    args = parser.parse_args()
    try:
        print(json.dumps(export_screen(args.report, args.out, replace=args.replace)))
    except (OSError, ValueError, KeyError, TypeError, AttributeError, zipfile.BadZipFile) as error:
        parser.error(str(error))
