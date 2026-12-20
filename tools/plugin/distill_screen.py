"""Fit a small public linear head from an operator's local SRVIEW01 model.
Exports only quantized class weights. No embeddings, crops or example IDs.
"""
import argparse
import hashlib
import struct
from pathlib import Path
import numpy as np


def fit(x, y):
    w = x.T @ np.linalg.solve(x @ x.T + .09 * np.eye(len(x)), y)
    scale = np.maximum(np.abs(w).max(axis=0), 1e-6) / 127
    return scale.astype("<f4"), np.rint(w.T / scale[:, None]).astype("i1")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("dest", type=Path)
    args = parser.parse_args()
    raw = args.source.read_bytes()
    if raw[:8] != b"SRVIEW01" or hashlib.sha256(raw[:-32]).digest() != raw[-32:]:
        raise ValueError("invalid training export")
    rows, k = struct.unpack_from("<II", raw, 8)
    if not 20 <= rows <= 4096 or not 2 <= k <= 19 or len(raw) != 132 + 4*rows*(3312+k):
        raise ValueError("invalid dimensions")
    codes = raw[80:80+k].decode()
    x = np.frombuffer(raw, "<f4", rows * 3312, 100).reshape(rows, -1).astype(float)
    alpha = np.frombuffer(raw, "<f4", rows*k, 100 + 4*rows*3312).reshape(rows, k)
    labels = (np.exp(4 * (np.clip(x @ x.T, -1, 1) - 1)) + .1 * np.eye(rows)) @ alpha
    if not np.allclose(labels, np.eye(k)[labels.argmax(axis=1)], atol=.001):
        raise ValueError("expected one-hot targets")
    keep = np.flatnonzero(labels.sum(axis=0) > 5.5)
    names = "".join(codes[i] for i in keep)
    y = labels[:, keep].round()
    y[y.sum(axis=1) == 0, names.index("x")] = 1
    # Exclude bottom strip and corners containing account / stream overlays.
    x[:, :432].reshape(rows, 9, 16, 3)[:, -1] = 0
    x[:, 432:].reshape(rows, 5, 18, 32)[:, :, -2:] = 0
    # Deterministic folds give a smoke test, not an independent game session.
    fold = np.random.default_rng(90).permutation(rows) % 5
    out = np.zeros_like(y)
    for f in range(5):
        scale, coeff = fit(x[fold != f], y[fold != f])
        out[fold == f] = (x[fold == f] @ coeff.T) * scale
    best = out.argmax(axis=1)
    second = np.sort(out, axis=1)[:, -2]
    use = (out.max(axis=1) >= .55) & (out.max(axis=1)-second >= .3) & (best != names.index("x"))
    print("folds", rows, "classes", names, "accepted", int(use.sum()), "correct", int((use & (best == y.argmax(axis=1))).sum()))
    scale, coeff = fit(x, y)
    body = scale.tobytes() + coeff.tobytes()
    head = struct.pack("<8sII32s32s20s", b"SRLIN001", len(names), len(names),
                       hashlib.sha256(names.encode()+body).digest(), raw[48:80], names.encode())
    args.dest.write_bytes(head + body + hashlib.sha256(head+body).digest())


if __name__ == "__main__":
    main()
