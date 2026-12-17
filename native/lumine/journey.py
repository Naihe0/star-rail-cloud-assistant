"""One local, action-only SASH stream. No network or input adapter."""
import re
import continuous


def instruction(tone, seed):
    if tone not in ("blue", "purple"):
        raise ValueError("invalid-journey")
    marker = "蓝色菱形任务标记" if tone == "blue" else "紫色同行任务星标"
    goal = f"立刻向前跑去{marker}的位置。按住W，鼠标左右控制视角。"
    if seed is not None:
        if (not isinstance(seed, list) or len(seed) != 2
                or not all(type(v) is int and 0 <= v <= 100 for v in seed)):
            raise ValueError("invalid-seed")
        goal += f"起点有多个目标，跟随起始画面横向{seed[0]}%、纵向{seed[1]}%处的标记。"
    return goal


def render(raw, parse_output):
    """Admit only a single movement or horizontal aim, never a raw slot."""
    proposal, reason = continuous.normalize(raw, parse_output)
    if reason != "unsupported-control" or not isinstance(raw, str) or len(raw) > 512:
        return proposal, reason, None
    # Only an already well-formed navigation block can be reduced. Reject
    # clicks, combinations, wheel, disjoint keys and outlier mouse values.
    header = re.fullmatch(
        r"<\|action_start\|>([+-]?[0-9]{1,4}) ([+-]?[0-9]{1,4}) 0"
        r"((?:<\|action_sep\|> *(?:[WASDwasd] *)?){6}<\|action_end\|>)", raw)
    if not header:
        return proposal, reason, None
    dx, dy = int(header[1]), int(header[2])
    if abs(dx) > 960 or abs(dy) > 180 or (not dy and abs(dx) <= 120):
        return proposal, reason, None
    horizontal = f"<|action_start|>{max(-120, min(dx, 120))} 0 0{header[3]}"
    bounded, invalid = continuous.normalize(horizontal, parse_output)
    if invalid or bounded["kind"] == "wait":
        return proposal, reason, None
    return bounded, None, horizontal


class Journey:
    """Commit a turn only after a matching, acknowledged movement receipt.

    Cold-start on changed actions or a new segment. Only the last, private
    token can advance the stream. A caller cannot submit model messages.
    """
    def __init__(self, server, template, parse_output, end):
        self.server = server
        self.template = template
        self.parse = parse_output
        self.end = end
        self.pending = None
        self.scope = None
        self.system = None
        self.counter = 0

    def clear(self):
        self.pending = self.scope = self.system = None
        self.server._do_reset(source="route-boundary")
        self.server._stateless = True

    def infer(self, request, image):
        if set(request) != {"goal", "jpeg", "tone", "seed", "receipt"} or request["goal"] != "journey":
            raise ValueError("invalid-journey")
        task = instruction(request["tone"], request["seed"])
        server = self.server
        receipt = request["receipt"]
        corrected = []
        if receipt is None:
            self.clear()
            self.scope = task
            self.system = self.template.replace("<thinking_mode>", "Instant").replace("<instruction>", task)
        else:
            if (type(receipt) is not int or not self.pending or receipt != self.pending[0]
                    or task != self.scope):
                self.clear()
                raise ValueError("invalid-journey-receipt")
            _, last_image, last_reply, reduced = self.pending
            self.pending = None
            if reduced is None:
                server._record_history(last_image, last_reply)
                server._advance_context_window()
            else:
                # Prefill the actual approved horizontal movement, never
                # retain a discarded camera axis in the recurrent state.
                server._do_reset(source="route-reduced")
                corrected = [last_image, {"role": "assistant", "content": reduced}]
        server._stateless = False
        # Keep a bounded recent window on a GPU shared with the game.
        server._action_window_frames = 24
        messages = [{"role": "system", "content": self.system}, *corrected, *server._state.history, image]
        try:
            reply, timing = server._handle_chat(messages, max_tokens=128, action_only=True)
        finally:
            server._executor.set_action_only(False)
        raw = reply.removesuffix(self.end)
        proposal, rejection, reduced = render(raw, self.parse)
        self.counter += 1
        if rejection is None and proposal["kind"] in ("drive", "look", "walk", "wait"):
            self.pending = self.counter, image, reply, reduced
        # Report only categories, not untrusted controller strings or keys.
        detail = None
        if rejection:
            head = re.match(r"^<\|action_start\|>([+-]?\d+) ([+-]?\d+) ([+-]?\d+)<\|action_sep\|>", raw)
            if head and len(raw) <= 512:
                dx, dy, wheel = map(int, head.groups())
                detail = ("wheel" if wheel else "vertical" if dy else "large-turn" if abs(dx) > 120
                          else "other")
        return {"proposal": proposal, "rejection": rejection, "token": self.counter,
                "projected": reduced is not None, "corrected": bool(corrected),
                "cached": 0 if timing["cold_start"] else min(23, timing["n_cached"]),
                "cold": bool(timing["cold_start"]), "detail": detail}
