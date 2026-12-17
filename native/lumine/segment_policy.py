"""Private, local Lumine 2 policy. A closed choice is not a keyboard sequence."""
import math
from continuous import drive

NAMES = {
    "W": "前进", "A": "左移", "S": "后退", "D": "右移",
    "L": "镜头左转", "R": "镜头右转", "X": "停",
}
BLOCKED = {"left": "L", "right": "R", **{k: k for k in "WASD"}}
TERRAIN = {
    "obstacle": "比较角色左右两边的地面通路，优先绕过近处的障碍。",
    "elevation": "标记与角色可能不在同一层。先找楼梯或坡道的入口，避免撞墙。",
    "left-open": "刚才向左移有位移，先沿障碍左侧绕过去，通路打开后再靠近标记。",
    "right-open": "刚才向右移有位移，先沿障碍右侧绕过去，通路打开后再靠近标记。",
    "left-blocked": "左移未能脱困，观察右侧和身后的空间。",
    "right-blocked": "右移未能脱困，观察左侧和身后的空间。",
}


def objective(req):
    if not isinstance(req, dict) or req.get("goal") != "segment" or set(req) - {"jpeg", "segment", "goal", "target"}:
        raise ValueError("invalid-segment")
    segment = req.get("segment")
    if (not isinstance(segment, dict) or set(segment) - {"tone", "phase", "meters", "blocked", "passage", "inputMode", "terrain"}
            or segment.get("inputMode", "pulse") not in ("pulse", "continuous", "native")
            or segment.get("tone") not in ("blue", "purple")):
        raise ValueError("invalid-segment")
    phase, meters, blocked = (segment.get(k) for k in ("phase", "meters", "blocked"))
    terrain = segment.get("terrain")
    if "terrain" in segment and (phase != "recover" or segment.get("inputMode") != "continuous"
                                 or not isinstance(terrain, str) or terrain not in TERRAIN):
        raise ValueError("invalid-terrain")
    if (phase not in ("follow", "orient", "recover", "search", "passage", "curve")
            or (phase == "curve" and segment.get("inputMode") not in ("continuous", "native"))
            or ("passage" in segment) != (phase == "passage")
            or ("meters" in segment and (type(meters) is not int or not 0 <= meters <= 999))
            or ("blocked" in segment and (phase not in ("recover", "search") or blocked not in BLOCKED))):
        raise ValueError("invalid-feedback")
    marker = "紫色同行任务星标" if segment["tone"] == "purple" else "蓝色任务标记"
    if phase == "search":
        if "target" in req or "meters" in segment:
            raise ValueError("invalid-search")
        aim = f"{marker}暂时离开视野。根据路面和小地图转动镜头寻找原目标，不移动角色。"
    else:
        xy = req.get("target")
        if (not isinstance(xy, list) or len(xy) != 2 or not all(type(n) is int and 0 <= n <= 100 for n in xy)):
            raise ValueError("invalid-segment-target")
        x, y = xy
        side = "右侧" if x > 55 else "左侧" if x < 45 else "正前方"
        aim = f"当前目标在画面{side}，横坐标为屏幕宽度的{x}%，纵坐标为高度的{y}%。"
        if meters is not None and phase == "recover":
            aim += f"距离{meters}米。"
    if phase == "orient":
        aim += "转动镜头使标记靠近画面中央。"
    aligned = False
    if phase == "passage":
        span = segment["passage"]
        if (not isinstance(span, list) or len(span) != 2 or not all(type(n) is int and 0 <= n <= 100 for n in span)
                or span[1] - span[0] < 7):
            raise ValueError("invalid-passage")
        aligned = span[0] <= 55 and span[1] >= 45
        side = "左侧" if sum(span) < 90 else "右侧" if sum(span) > 110 else "前方"
        aim = (f"目标可能隔墙或在楼上。连续台阶入口在画面{side}，"
               f"横向范围为{span[0]}%至{span[1]}%。"
               + ("正对入口时沿路上楼，偏离入口时先对准入口。" if aligned else "先转动镜头使楼梯入口居中。"))
    if phase == "follow":
        aim += "考虑地形，前面被挡住时侧移绕行。"
    if phase == "recover":
        aim += "刚才没能接近目标。观察楼梯、转角、墙壁和通路，选择能绕过障碍的方向。"
    if blocked is not None:
        aim += f"上次{NAMES[BLOCKED[blocked]]}无效，请换个方向。"
    if terrain:
        # Keep the free-form answer and confidence vetoes. A shorter menu
        # prevents a stale target cue from dominating a confirmed detour.
        choices = "ASDX" if blocked == "W" else "WASDLRX".replace(BLOCKED.get(blocked, ""), "")
        if terrain.endswith("-blocked"):
            choices = choices.replace("A" if terrain == "left-blocked" else "D", "")
        menu = "、".join(k + NAMES[k] for k in choices)
        failed = f"{NAMES[BLOCKED[blocked]]}无效。" if blocked else ""
        return (f"游戏角色卡住了。{failed}{TERRAIN[terrain]}本次只选一步脱困动作。"
                f"可选动作有{menu}。只输出一个可选的大写字母。"), choices
    if phase == "curve":
        if not 2 <= abs(x - 50) <= 14:
            raise ValueError("invalid-curve")
        turn = "左" if x < 50 else "右"
        aim += "沿路向前，偏差小时边走边调整镜头，路被挡住时先原地转向。"
        choices, menu = "WADX", f"W按住前进同时向{turn}微调镜头、A原地左转、D原地右转、X停止"
    elif phase == "passage" and aligned:
        choices, menu = "WADX", "W沿路前进、A向左转动镜头、D向右转动镜头、X停"
    elif phase in ("orient", "search", "passage"):
        choices, menu = "ADX", "A向左转动镜头、D向右转动镜头、X停止"
    else:
        choices = "WASDLRX".replace(BLOCKED[blocked], "") if blocked else "WASDLRX"
        menu = "、".join(k + NAMES[k] for k in choices)
    prompt = "根据游戏截图选择最能接近任务目标的一个动作。" + aim + menu + "。只输出一个大写字母。"
    return prompt, choices


def select(scores, choices, top, phase, target, meters, input_mode="pulse"):
    """Reject non-answers and uncertain rankings, including out-of-menu tokens."""
    decline = {"kind": "decline"}
    if (len(scores) != len(choices) or any(not math.isfinite(n) or not 0 <= n <= 1 for n in scores)
            or abs(sum(scores) - 1) > .001):
        raise ValueError("invalid-scores")
    index = max(range(len(scores)), key=scores.__getitem__)
    choice = choices[index]
    score = round(scores[index], 4)
    if choice != top:
        return decline, "outside-menu", score
    if score < .42 or score - sorted(scores)[-2] < .075:
        return decline, "uncertain-choice", score
    if choice == "X":
        return {"kind": "wait"}, None, score
    if phase in ("orient", "search", "passage", "curve") and choice in "AD":
        choice = {"A": "L", "D": "R"}[choice]
    if choice in "LR":
        # Only the model chooses the direction. Calibrate a single horizontal
        # step for this client instead of passing through any mouse output.
        size = 100 if target is None or phase == "passage" else min(115, max(24, round(abs(target[0] - 50) * 12.6)))
        return {"kind": "look", "dx": size if choice == "R" else -size}, None, score
    if input_mode == "continuous" and choice == "W" and phase in ("follow", "curve"):
        # A full six-slot hold signals intent to continue. Only the client
        # may renew it, after independently confirming distance and feedback.
        ms = 198 if meters is None else max(132, min(198, 33 * (meters - 1)))
        dx = 0 if phase == "follow" else max(-108, min(108, 10 * (target[0] - 50)))
        return drive("W", 0, ms, dx), None, score
    if choice not in "WASD" or phase not in ("follow", "recover", "passage"):
        raise ValueError("invalid-selection")
    ms = 132 if meters is not None and meters <= 4 else 198 if choice == "W" else 165
    return {"kind": "walk", "key": choice, "ms": ms}, None, score


def decide(server, torch, req, current, prior):
    """One image prefill and one constrained decision. Reset KV across steps.
    The pinned engine is shared with the native action-only worker. A short,
    actual before/after pair is used only when recovering from a failed move.
    """
    prompt, choices = objective(req)
    processor = server._processor
    tokens = [processor.tokenizer.encode(k, add_special_tokens=False) for k in choices]
    if any(len(t) != 1 for t in tokens) or len({t[0] for t in tokens}) != len(choices):
        raise ValueError("incompatible-vocabulary")
    ids = [t[0] for t in tokens]
    content, images = [], []
    phase = req["segment"]["phase"]
    if prior:
        if len(prior) != 1 or phase != "recover":
            raise ValueError("invalid-segment-history")
        photo, action = prior[0]
        key = action["key"] if action["kind"] in ("walk", "drive") else ("L" if action["dx"] < 0 else "R")
        content.extend([photo["content"][0], {"type": "text", "text": f"上次{NAMES[key]}前的画面。现在的画面如下。"}])
        images.append(server._decode_image(photo["content"][0]["image_url"]["url"]))
    content.extend([current["content"][0], {"type": "text", "text": prompt}])
    images.append(server._decode_image(current["content"][0]["image_url"]["url"]))
    rendered = processor.apply_chat_template([{"role": "user", "content": content}],
                                              tokenize=False, add_generation_prompt=False)
    rendered += "<|im_start|>assistant\n选择："
    server._do_reset(source="stateless")
    with torch.inference_mode():
        z, pv, thw = server._tokenise_rendered(rendered, images)
        logits, _ = server._executor.prefill(server._state.req, z, pixel_values=pv, grid_thw=thw)
        vector = logits.reshape(-1, logits.shape[-1])[-1].float()
        scores = vector[ids].softmax(-1).tolist()
        best = int(vector.argmax().item())
    top = choices[ids.index(best)] if best in ids else None
    return select(scores, choices, top, phase, req.get("target"), req["segment"].get("meters"),
                  req["segment"].get("inputMode", "pulse"))
