"""Bounded rendering of Lumine 2's six 33 ms slots for navigation only."""
import re


def drive(key, start, ms, dx):
    if (key != "W" or not all(type(n) is int for n in (start, ms, dx))
            or start < 0 or ms <= 0 or start + ms > 198
            or start % 33 or ms % 33 or abs(dx) > 120):
        raise ValueError("invalid-drive")
    return dict(kind="drive", key=key, start=start, ms=ms, dx=dx)


def drive_history(value):
    if not isinstance(value, dict) or set(value) != {"kind", "key", "start", "ms", "dx"} or value["kind"] != "drive":
        raise ValueError("bad-history")
    v = drive(value["key"], value["start"], value["ms"], value["dx"])
    return v["dx"], ["W" if v["start"] <= i * 33 < v["start"] + v["ms"] else "" for i in range(6)]


def normalize(reply, parse_output):
    """Do not trust the upstream padding or integer division of mouse deltas.

    A single interval of W may start late, end early or overlap a camera turn.
    No combination with a second key, click, vertical look or scroll is legal.
    """
    decline = {"kind": "decline"}
    if not isinstance(reply, str) or len(reply) > 512 or reply.count("<|action_sep|>") != 6:
        return decline, "slot-count"
    header = re.match(r"^<\|action_start\|>([+-]?[0-9]{1,4}) 0 0<\|action_sep\|>", reply)
    if not header or abs(int(header[1])) > 120:
        return decline, "unsupported-control"
    try:
        _, slices = parse_output(reply)
    except (ValueError, TypeError):
        return decline, "unsupported-control"
    if len(slices) != 6:
        return decline, "slot-count"
    dx = int(header[1])
    active = []
    for i, ((_, y, wheel), keys) in enumerate(slices):
        if y or wheel or len(keys) > 1 or (keys and keys[0] not in ("w", "a", "s", "d")):
            return decline, "unsupported-control"
        if keys:
            active.append((i, keys[0]))
    if not active:
        return (dict(kind="look", dx=dx) if dx else dict(kind="wait")), None
    start, key = active[0]
    if active != [(i + start, key) for i in range(len(active))]:
        return decline, "mixed-or-gapped-movement"
    if key == "w":
        return drive("W", start * 33, len(active) * 33, dx), None
    if dx or start:
        return decline, "unsupported-control"
    return dict(kind="walk", key=key.upper(), ms=len(active) * 33), None


def native_task(req):
    ctx = req["segment"]
    label = "紫色同行任务星标" if ctx["tone"] == "purple" else "蓝色任务标记"
    if ctx["phase"] == "search":
        return f"原地水平转动视角，寻找{label}。"
    x, y = req["target"]
    task = f"沿可通行的道路前往{label}，横坐标{x}%，纵坐标{y}%。"
    if "meters" in ctx:
        task += f"剩余{ctx['meters']}米。"
    if ctx["phase"] == "passage":
        a, b = ctx["passage"]
        task += f"前方有楼梯，从屏幕横向{a}%到{b}%的入口上楼。"
    if ctx["phase"] == "recover":
        task += "前方受阻，根据通路选择绕行方向。"
    if ctx["phase"] == "orient":
        task += "先原地水平转动视角对准目标。"
    else:
        task += "持续按住W沿道路前进，同时水平移动鼠标微调方向。接近时缩短按键时间。"
    return task + "只移动和水平转向，不点击，不交互。"
