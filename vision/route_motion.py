"""Measure sparse background motion. Inputs are two game JPEGs, with no device access."""
import base64
import json
import sys

import cv2 as cv
import numpy as np

W, H = 640, 360
MASK = np.zeros((H, W), np.uint8)
# Ignore the avatar, minimap, quest text, party, and the bottom strip.
MASK[54:292, 126:248] = 255
MASK[54:292, 396:517] = 255


def decode(payload):
    data = np.frombuffer(payload, np.uint8)
    if data.size < 16 or data.size > 8_000_000 or payload[:2] != b'\xff\xd8':
        raise ValueError('bad jpeg')
    im = cv.imdecode(data, cv.IMREAD_GRAYSCALE)
    if im is None or im.size > 16_000_000:
        raise ValueError('bad image')
    h, w = im.shape
    s = min(w / 16, h / 9)
    x, y = round((w - s * 16) / 2), round((h - s * 9) / 2)
    if s < 48:
        raise ValueError('small image')
    return im.shape, cv.resize(im[y:y+round(9*s), x:x+round(16*s)], (W, H), interpolation=cv.INTER_AREA)


def estimate(before, after):
    """Unsigned displacement on either side, for checking a walking step."""
    pts = cv.goodFeaturesToTrack(before, 192, 0.016, 9, mask=MASK, blockSize=5)
    if pts is None:
        return [None, None]
    opts = dict(winSize=(17, 17), maxLevel=2,
                criteria=(cv.TERM_CRITERIA_EPS | cv.TERM_CRITERIA_COUNT, 18, .03))
    nxt, a, _ = cv.calcOpticalFlowPyrLK(before, after, pts, None, **opts)
    rev, b, _ = cv.calcOpticalFlowPyrLK(after, before, nxt, None, **opts)
    good = ((a.ravel() == 1) & (b.ravel() == 1) &
            (np.linalg.norm((pts - rev).reshape(-1, 2), axis=1) < 1.2))
    delta = np.linalg.norm((nxt - pts).reshape(-1, 2), axis=1)

    def side(mask):
        values = delta[mask & good]
        return round(float(np.median(values)), 3) if len(values) >= 9 else None

    return [side(pts[:, 0, 0] < W / 2), side(pts[:, 0, 0] > W / 2)]


def camera_pan(before, after, direction):
    """Confirm a commanded large camera turn, never infer a walk from it."""
    if direction not in (-1, 1):
        return None
    # A camera turn moves the background in the opposite direction. Search
    # both directions so a repeating pattern cannot win by construction.
    # Ignore the map, player, party list and bottom HUD.
    candidates = []
    unique = 0
    width, height = 24, 19
    for x in (115, 143, 171, 199, 227, 255, 361, 389, 417, 445, 473, 501):
        for y in range(47, 280, 29):
            target = before[y:y+height, x:x+width]
            if np.std(target) < 3:
                continue
            window = after[y-17:y+height+17, x-98:x+width+98]
            ncc = cv.matchTemplate(window, target, cv.TM_CCOEFF_NORMED)
            _, best, _, (i, j) = cv.minMaxLoc(ncc)
            if best < .76 or abs(j-17) >= 16:
                continue
            ncc[:, max(0, i-7):i+8] = 0
            if np.max(ncc) > best - .045:
                continue
            unique += 1
            dx = (98-i)*direction
            if 16 <= abs(dx) <= 88:
                candidates.append((dx, x < W/2, y))

    def cluster(sign):
        group = [v for v in candidates if v[0]*sign > 0]
        return max(([v for v in group if abs(v[0]-center[0]) <= 12] for center in group),
                   key=len, default=[])

    agreeing = cluster(1)
    if (len(agreeing) < max(8, .18*unique, 2*len(cluster(-1)))
            or len({v[2] for v in agreeing}) < 3
            or min(sum(v[1] == side for v in agreeing) for side in (False, True)) < 2):
        return None
    shift = float(np.median([v[0] for v in agreeing]))
    return shift if shift >= 23 else None


def measure(before, after, turn=0):
    if not turn:
        return estimate(before, after)
    # Unsigned optical flow is useful for detecting stalls on foot. It
    # cannot prove a pan in the intended direction.
    confirmed = camera_pan(before, after, turn)
    return [confirmed, None]


def main():
    cv.setNumThreads(1)
    print('ready', flush=True)
    while line := sys.stdin.buffer.readline(22_000_000):
        if not line.endswith(b'\n'):
            return
        try:
            signed, a, b = line.rstrip().split(b' ')
            if signed not in (b'0', b'-1', b'1'):
                raise ValueError('invalid turn')
            sa, first = decode(base64.b64decode(a, validate=True))
            sb, second = decode(base64.b64decode(b, validate=True))
            if sa != sb:
                raise ValueError('different frames')
            print(json.dumps(measure(first, second, int(signed)), allow_nan=False), flush=True)
        except (ValueError, cv.error):
            print('null', flush=True)


if __name__ == '__main__':
    main()
