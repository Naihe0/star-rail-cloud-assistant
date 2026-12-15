"""Private stdin/stdout adapter to the pinned SASH engine. No HTTP or game input."""
import base64
import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import time

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from weights import SPEC, verify

GOALS = {
    "approach": "朝当前可见的蓝色菱形任务标记慢走一步。只允许一个方向键。看不到或已到达时保持静止。",
    "align": "轻微水平转动视角，使可见的蓝色菱形任务标记靠近画面正中。看不到或已对齐时保持静止。",
    "landmark": "朝画面中指定路线前方唯一可见的入口慢走一步。只允许一个方向键。如果目标不唯一或已出现交互提示则保持静止。",
}
LIMIT = 11_000_000


def verify_source(path):
    def git(*args):
        return subprocess.check_output(["git", "-C", str(path), *args], text=True,
                                       timeout=20, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).strip()
    if git("rev-parse", "HEAD") != SPEC["serverRevision"]:
        raise ValueError("unexpected-server-version")
    if git("status", "--porcelain", "--untracked-files=all", "--", "server"):
        raise ValueError("modified-server")


def configure(root):
    code = root / "upstream"
    server, model = code / "server", root / "model"
    verify_source(code)
    if {item.name for item in model.iterdir()} != set(SPEC["files"]):
        raise ValueError("unexpected-model-contents")
    verify(model)
    os.chdir(server)
    sys.path.insert(0, str(server))
    os.environ.update(MODEL_PATH=str(model), MAX_LEN="32768", TP_SIZE="1", HF_HUB_OFFLINE="1",
                      TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1", DO_NOT_TRACK="1",
                      VISION_FEATURE_CACHE="0", ACTION_FORMAT_GUARD="1", TOKENIZERS_PARALLELISM="false")
    for var, name in [("TRITON_CACHE_DIR", "triton"), ("CUDA_CACHE_PATH", "cuda"),
                      ("TORCH_EXTENSIONS_DIR", "torch-extensions"), ("HF_HOME", "huggingface"),
                      ("XDG_CACHE_HOME", "xdg")]:
        path = Path(".install-cache/windows") / name
        path.mkdir(parents=True, exist_ok=True)
        os.environ[var] = str(path.resolve()) if str(path.resolve()).isascii() else str(path)


def limited_action(slices):
    """Keep one continuous primitive or decline the entire batch."""
    decline = {"kind": "decline"}
    if len(slices) != 6:
        return decline
    dx, held = 0, []
    for (x, y, wheel), keys in slices:
        if y or wheel or len(keys) > 1 or (keys and keys[0] not in ("w", "a", "s", "d")):
            return decline
        if x and (abs(x) > 20 or (dx and (x < 0) != (dx < 0))):
            return decline
        dx += x
        held.append(keys[0] if keys else None)
    keys = [key for key in held if key]
    if keys:
        if dx or len(set(keys)) != 1 or held[:len(keys)] != keys:
            return decline
        return {"kind": "walk", "key": keys[0].upper(), "ms": len(keys) * 33}
    return {"kind": "look", "dx": dx} if dx else {"kind": "wait"}


def viewport(jpeg):
    from PIL import Image
    with Image.open(io.BytesIO(jpeg)) as im:
        if im.format != "JPEG" or im.width * im.height > 16_000_000 or not 1.25 <= im.width/im.height <= 3:
            raise ValueError("invalid-jpeg")
        s = min(im.width / 16, im.height / 9)
        if s < 48:
            raise ValueError("small-jpeg")
        w, h = round(s*16), round(s*9)
        x, y = (im.width-w)//2, (im.height-h)//2
        view = im.crop((x,y,x+w,y+h)).convert("RGB")
        if view.size != (1280, 720):
            view = view.resize((1280, 720), Image.Resampling.BICUBIC)
        compressed = io.BytesIO()
        view.save(compressed, "JPEG", quality=86)
        return base64.b64encode(compressed.getvalue()).decode("ascii")


def objective(req):
    if (not isinstance(req, dict) or set(req) not in ({"goal", "jpeg"}, {"goal", "jpeg", "target"})
            or req["goal"] not in GOALS):
        raise ValueError("invalid-task")
    text = GOALS[req["goal"]]
    if "target" in req:
        xy = req["target"]
        if (not isinstance(xy, list) or len(xy) != 2 or
                not all(type(n) is int and 0 <= n <= 100 for n in xy)):
            raise ValueError("invalid-target")
        text += f"目标地点在画面宽度的{xy[0]}%、高度的{xy[1]}%附近，坐标从左上角量起。"
    return text


def write(data):
    print(json.dumps(data, allow_nan=False), file=sys.__stdout__, flush=True)


def run(root):
    start = time.perf_counter()
    configure(root)
    import torch
    if (not torch.cuda.is_available() or torch.cuda.get_device_capability() < (8, 9) or
            torch.cuda.mem_get_info()[0] < 14 * 2**30):
        write({"error": "gpu-budget"})
        return
    from sash import server
    from sash.protocol.action_validation import parse_output
    from sash.special_tokens import IM_END
    # Same engine as the official --stateless --no-reasoning server, without
    # starting uvicorn, creating a request log or accepting any network clients.
    server._reasoning = False
    server._stateless = True
    server._kv_window = 32768
    server._force_thinking_steps = -1
    server.init_engine()
    template = Path("sash/assets/default_prompt.txt").read_text(encoding="utf-8")
    if not all(key in template for key in ("<thinking_mode>", "<instruction>")):
        raise RuntimeError("unrecognized-template")
    write({"ready": SPEC["revision"], "engine": SPEC["serverRevision"],
           "loadMs": round((time.perf_counter()-start)*1000),
           "peakMiB": round(torch.cuda.max_memory_allocated()/2**20)})
    while line := sys.stdin.buffer.readline(LIMIT):
        if not line.endswith(b"\n"):
            return
        try:
            req = json.loads(line)
            if req == {"close": True}:
                return
            task = objective(req)
            start = time.perf_counter()
            data = viewport(base64.b64decode(req["jpeg"], validate=True))
            system = template.replace("<thinking_mode>", "Instant").replace("<instruction>", task)
            messages = [{"role": "system", "content": system},
                        {"role": "user", "content": [{"type": "image_url",
                         "image_url": {"url": "data:image/jpeg;base64," + data}}]}]
            reply, _ = server._handle_chat(messages, max_tokens=128, action_only=True)
            _, actions = parse_output(reply.removesuffix(IM_END))
            proposal = limited_action(actions)
            write({"proposal": proposal, "ms": round((time.perf_counter()-start)*1000, 2),
                   "peakMiB": round(torch.cuda.max_memory_allocated()/2**20)})
        except (OSError, ValueError, KeyError, TypeError):
            write({"error": "invalid-frame-or-proposal"})


if __name__ == "__main__":
    with contextlib.redirect_stdout(sys.stderr):
        run(Path(sys.argv[1]).resolve(strict=True))
