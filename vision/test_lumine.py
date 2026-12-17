"""Offline checks for the optional local worker. No CUDA, network, or game."""
import base64
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch


def load(name):
    path = Path(__file__).resolve().parents[1] / "native" / "lumine" / (name + ".py")
    spec = importlib.util.spec_from_file_location("ui_local_" + name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


worker = load("worker")


class WorkerPolicyTests(unittest.TestCase):
    def test_instant_and_diagnostics_require_an_offline_process(self):
        worker.check_policy({"goal": "segment", "segment": {"inputMode": "continuous"}})
        for request in (None, [], {"goal": "journey", "offline": True}, {"goal": "approach"},
                        {"goal": "segment"}, {"goal": "segment", "segment": {}},
                        {"goal": "segment", "segment": {"inputMode": "native"}},
                        {"goal": "segment", "segment": {"inputMode": "pulse"}}):
            with self.assertRaisesRegex(ValueError, "structured-navigation-required"):
                worker.check_policy(request)
        worker.check_policy({"goal": "journey"}, offline=True)
        worker.check_policy({"goal": "segment", "segment": {"inputMode": "native"}}, offline=True)

    def test_live_pipe_only_scores_structured_requests(self):
        # No Instant template, token stream or chat endpoint in this fixture.
        cuda = SimpleNamespace(is_available=lambda: True, get_device_capability=lambda: (8, 9),
                               mem_get_info=lambda: (16 * 2**30, 24 * 2**30),
                               max_memory_allocated=lambda: 0)
        server = SimpleNamespace(init_engine=lambda: None)
        modules = {"torch": SimpleNamespace(cuda=cuda), "sash": SimpleNamespace(server=server),
                   "sash.protocol.action_validation": SimpleNamespace(parse_output=None)}
        aim = {"phase": "curve", "tone": "blue", "meters": 31, "inputMode": "continuous"}
        request = dict(goal="segment", segment=aim, target=[63, 31], jpeg="YWJj")
        messages = [{"goal": "journey"}, dict(request, segment=dict(aim, inputMode="native")),
                    request, {"close": True}]
        stdin = SimpleNamespace(buffer=io.BytesIO(b"".join(json.dumps(m).encode() + b"\n" for m in messages)))
        output = []
        proposal = worker.continuous.drive("W", 0, 198, 108)
        with (patch.dict(sys.modules, modules), patch.object(sys, "stdin", stdin),
              patch.object(worker, "configure"), patch.object(worker, "write", output.append),
              patch.object(worker, "viewport", return_value="YWJj") as decode,
              patch.object(worker.segment_policy, "decide", return_value=(proposal, None, .988)) as score):
            worker.run(Path("."))
        self.assertFalse(output[0]["offline"])
        self.assertEqual(output[1:3], [{"error": "invalid-frame-or-proposal"}] * 2)
        self.assertEqual(output[3]["choiceScore"], .988)
        self.assertEqual(output[3]["proposal"], proposal)
        decode.assert_called_once_with(b"abc")
        score.assert_called_once_with(server, modules["torch"], request, worker.photo("YWJj"), [])


class JourneyTests(unittest.TestCase):
    def test_instant_waits_warm_the_cache_only_after_ack(self):
        zero = ((0, 0, 0), [])
        frames = []

        class Server:
            _executor = SimpleNamespace(set_action_only=lambda value: None)

            def _do_reset(self, source):
                self._state = SimpleNamespace(history=[])

            def _record_history(self, image, reply):
                self._state.history.extend([image, dict(role="assistant", content=reply)])

            def _advance_context_window(self):
                self._state.history = self._state.history[-46:]

            def _handle_chat(self, messages, **kwargs):
                frames.append((messages, kwargs))
                n = len(self._state.history)//2
                return self.reply, {"n_cached": n, "cold_start": n == 0}

        server = Server()
        server.reply = "<|action_start|>0 0 0" + "<|action_sep|>" * 6 + "<|action_end|>"
        stream = load("journey").Journey(server, "<thinking_mode> <instruction>", lambda raw: ("", [zero]*6), "END")
        request = dict(goal="journey", jpeg="abc", tone="blue", seed=None, receipt=None)
        for i in range(27):
            reply = stream.infer(request, {"role": "user", "content": str(i)})
            self.assertEqual(reply["cached"], min(i, 23))
            self.assertEqual(reply["proposal"]["kind"], "wait")
            self.assertLessEqual(len(frames[-1][0]), 48)
            self.assertTrue(frames[-1][1]["action_only"])
            self.assertIn("Instant", frames[-1][0][0]["content"])
            self.assertEqual(frames[-1][0][0], frames[0][0][0])
            request["receipt"] = reply["token"]
        with self.assertRaises(ValueError):
            stream.infer(dict(request,tone="purple"), {})
        with self.assertRaises(ValueError):
            stream.infer(request, {})
        request["receipt"] = None
        server.reply = server.reply.replace("0 0 0", "-395 22 0")
        move = stream.infer(request, {"role":"user"})
        self.assertTrue(move["projected"])
        self.assertEqual(move["proposal"], dict(kind="look",dx=-120))
        fixed = stream.infer(dict(request,receipt=move["token"]), {"role":"user"})
        self.assertTrue(fixed["corrected"])
        self.assertIn("-120 0 0", frames[-1][0][2]["content"])
        self.assertNotIn("-395", str(frames[-1]))
        self.assertTrue(stream.infer(request, {})["cold"])

    def test_horizontal_projection_never_passes_other_controls(self):
        module = load("journey")
        wire = worker.prior_control(worker.continuous.drive("W",0,198,-90)).replace("-90 0 0","-90 25 0")
        parse = lambda raw: ("", [((0,0,0),["w"])]*6)
        ok,reason,history = module.render(wire,parse)
        self.assertIsNone(reason)
        self.assertEqual(ok,worker.continuous.drive("W",0,198,-90))
        self.assertEqual(history, worker.prior_control(ok))
        for invalid in [wire.replace("25 0","25 1"),wire.replace("25 0","181 0"),
                        wire.replace("-90","1001"),wire+"x",wire.replace(" W"," W D"),
                        wire.replace(" W"," F"),wire.replace(" W"," mouse_left"),wire+wire]:
            self.assertEqual(module.render(invalid,parse)[0]["kind"],"decline")
        for seed in ["walk",[True,10],[100,101],[-1,1]]:
            with self.assertRaises(ValueError):
                module.instruction("purple",seed)

weights = load("weights")
policy = load("segment_policy")
idle = ((0, 0, 0), [])


class WorkerTest(unittest.TestCase):
    def test_forward_window_can_start_and_stop_in_any_native_slot(self):
        c = worker.continuous
        def parse(block):
            slots = block.removesuffix("<|action_end|>").split("<|action_sep|>")[1:]
            return "", [((0, 0, 0), s.lower().split()) for s in slots]
        for i in range(6):
            for n in range(1, 7-i):
                for dx in (-119, 0, 117):
                    value = c.drive("W", i*33, n*33, dx)
                    wire = worker.prior_control(value)
                    self.assertEqual(c.normalize(wire, parse), (value, None))
        for args in [("F", 0, 99, 0), ("W", True, 33, 0), ("W", -33, 66, 0),
                     ("W", 33, 198, 0), ("W", 0, 0, 0), ("W", 0, 165, 121),
                     ("W", 0, 66.0, 1), ("W", 0, 594, 0)]:
            with self.assertRaises(ValueError):
                c.drive(*args)
        with self.assertRaises(ValueError):
            c.drive_history(dict(c.drive("W",0,132,12), click=True))

    def test_native_controls_and_constrained_choices_stay_distinct(self):
        c = worker.continuous
        wire = worker.prior_control(c.drive("W",0,198,21))
        w = ((0,0,0), ["w"])
        for slots in [[w]*5, [w,idle,w,idle,idle,idle], [w,((0,0,0),["s"])]+[idle]*4,
                      [((0,0,0),["w","d"])]*6, [((0,1,0),["w"])]*6,
                      [((0,0,1),[])]*6, [((0,0,0),["mouse_left"])]*6,
                      [((0,0,0),["f"])]*6, [((0,0,0),["d"])]*6]:
            self.assertEqual(c.normalize(wire,lambda b: ("",slots))[0]["kind"], "decline")
        for invalid in [None, "x"+wire, wire+wire, wire.replace("21 ", "130 "),
                        wire.replace("0 0", "0 1"), wire.replace("0 0", "1 0")]:
            self.assertEqual(c.normalize(invalid,lambda b: ("",[w]*6))[0]["kind"],"decline")
        ctx = dict(tone="blue",phase="curve",inputMode="continuous",meters=18)
        req = dict(goal="segment", segment=ctx, target=[57,37])
        self.assertEqual(policy.objective(req)[1], "WADX")
        self.assertIn("蓝色", c.native_task(req))
        self.assertEqual(policy.select([.8,.15,0,.05],"WADX","W","curve",
                                       req["target"],18,"continuous")[0], c.drive("W",0,198,70))
        for meters, duration in [(2,132), (3,132), (4,132), (6,165), (10,198)]:
            self.assertEqual(policy.select([.8,.15,0,.05],"WADX","W","follow",
                                           [50,37],meters,"continuous")[0], c.drive("W",0,duration,0))
        for change in [dict(inputMode="pulse"), dict(inputMode="invalid")]:
            with self.assertRaises(ValueError):
                policy.objective(dict(req, segment=dict(ctx,**change)))

    def test_only_one_contiguous_primitive(self):
        w = ((0, 0, 0), ["w"])
        key = ((0, 0, 0), ["f"])
        click = ((0, 0, 0), ["mouse_left"])
        look = ((-20, 0, 0), [])
        self.assertEqual(worker.limited_action([w]*3+[idle]*3), (dict(kind="walk", key="W", ms=99), None))
        self.assertEqual(worker.limited_action([look]*6), (dict(kind="look", dx=-120), None))
        self.assertEqual(worker.limited_action([idle]*6), (dict(kind="wait"), None))
        for series in [[w]*7, [w]*5, [w, idle, w], [w, key], [w, click], [w, look],
                       [look, ((1, 0, 0), [])], [((0, 0, 1), [])], [((0, 1, 0), [])],
                       [((21, 0, 0), [])], [((1, 0, 0), ["d"])], [((0, 0, 0), ["a", "d"])]]:
            if len(series) < 5:
                series += [idle] * (6-len(series))
            with self.subTest(slices=series):
                action, rejection = worker.limited_action(series)
                self.assertEqual(action, dict(kind="decline"))
                self.assertIsNotNone(rejection)

    def test_segment_has_only_fixed_goals(self):
        base = dict(phase="follow", tone="blue")
        def ask(task=base, **extras):
            return policy.objective(dict(goal="segment", jpeg="", segment=task, **extras))
        self.assertIn("60%", ask(target=[60, 30])[0])
        self.assertIn("紫色", ask(dict(phase="search", tone="purple"))[0])
        self.assertIn("无效", ask(dict(phase="recover", blocked="W", tone="blue"), target=[50, 25])[0])
        for change in [dict(prompt="extra"), dict(meters=True), dict(phase="search"), dict(tone="white"),
                       dict(blocked="W"), dict(phase="recover", blocked="F")]:
            with self.assertRaises(ValueError):
                ask(dict(base, **change), target=[50, 25])
        for change in [dict(target=[0, 101]), dict(target=[True, 3]), dict(history=[]), dict(instruction="")]:
            with self.assertRaises(ValueError):
                ask(**change)

    def test_segment_model_can_abstain_and_never_emits_arbitrary_keys(self):
        for top, scores, reason in [("D", [.49,.51,0], "uncertain-choice"),
                                    ("F", [.1,.9,0], "outside-menu")]:
            a, rejection, _ = policy.select(scores,"ADX",top,"search",None,None)
            self.assertEqual((a["kind"], rejection), ("decline", reason))
        self.assertEqual(policy.select([1,0,0],"ADX","A","search",None,None)[0],
                         dict(kind="look", dx=-100))
        self.assertEqual(policy.select([0,0,1],"ADX","X","orient",[67,27],None)[0],
                         dict(kind="wait"))
        for key in "WASDLRX":
            scores = [float(k == key) for k in "WASDLRX"]
            a, rejection, _ = policy.select(scores,"WASDLRX",key,"recover",[85,40],2)
            self.assertIsNone(rejection)
            if a["kind"] == "walk":
                self.assertIn(a["key"], "WASD")
                self.assertLessEqual(a["ms"],132)
            elif a["kind"] == "look":
                self.assertLessEqual(abs(a["dx"]),115)
            else:
                self.assertEqual(a,dict(kind="wait"))
        with self.assertRaises(ValueError):
            policy.select([float("nan"),0,0], "ADX","A","orient",[30,40],None)

    def test_segment_menu_respects_alignment_and_failure_feedback(self):
        def menu(phase, **context):
            segment = dict(tone="blue", phase=phase, **context)
            return policy.objective(dict(goal="segment", jpeg="", segment=segment, target=[37, 15]))[1]
        self.assertIn("W", menu("passage", passage=[43, 62]))
        self.assertNotIn("W", menu("passage", passage=[19, 40]))
        self.assertNotIn("W", menu("recover", blocked="W"))
        self.assertNotIn("L", menu("recover", blocked="left"))
        self.assertEqual("SDX", menu("recover", inputMode="continuous", blocked="W", terrain="left-blocked"))
        self.assertEqual("ASX", menu("recover", inputMode="continuous", blocked="W", terrain="right-blocked"))
        for invalid in ["custom text", None, 0, []]:
            with self.assertRaises(ValueError):
                menu("recover", inputMode="continuous", terrain=invalid)
        with self.assertRaises(ValueError):
            menu("follow", inputMode="continuous", terrain="elevation")
        with self.assertRaises(ValueError):
            menu("recover", terrain="obstacle")
        for bad in [[True, 80], [0, 101], [55, 54], [40, 40], [33]]:
            with self.assertRaises(ValueError):
                menu("passage", passage=bad)

    def test_only_fixed_objectives_and_clipped_coordinates(self):
        base = dict(goal="align", jpeg="image")
        self.assertIn("23%", worker.objective(dict(base, target=[23, 46])))
        for extra in [dict(goal="insert"), dict(prompt="custom"), dict(target=[1, 0.5]),
                      dict(target=[False, 1]), dict(target=[-1, 5]), dict(target=[55, 120])]:
            with self.assertRaises(ValueError):
                worker.objective(dict(base, **extra))

    def test_canonical_jpeg_and_no_partial_game_crop(self):
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("Pillow is optional")
        for size, fmt, ok in [((1200, 620), "JPEG", True), ((960, 720), "JPEG", True),
                              ((1200, 620), "PNG", False), ((320, 180), "JPEG", False),
                              ((900, 1100), "JPEG", False)]:
            raw = io.BytesIO()
            Image.new("RGB", size).save(raw, fmt)
            if ok:
                with Image.open(io.BytesIO(base64.b64decode(worker.viewport(raw.getvalue())))) as frame:
                    self.assertEqual(frame.format, "JPEG")
                    self.assertEqual(frame.size, (1280, 720))
            else:
                with self.assertRaises(ValueError):
                    worker.viewport(raw.getvalue())

    def test_hash_and_size_checked_on_resume_and_offline(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            file = root / "local.safetensors"
            payload = b"example-local-only"
            sha = hashlib.sha256(payload).hexdigest()
            part = root / (file.name + ".part")
            part.write_bytes(payload[:4])
            with patch.object(weights.urllib.request, "urlopen") as request:
                result = request.return_value.__enter__.return_value
                result.geturl.return_value = "https://example.invalid/ignored"
                result.status = 206
                result.headers = {"Content-Range": f"bytes 4-{len(payload)-1}/{len(payload)}"}
                result.read.side_effect = [payload[4:], b""]
                weights.fetch(root, file.name, len(payload), sha)
                self.assertEqual(file.read_bytes(), payload)
                weights.fetch(root, file.name, len(payload), sha)
                self.assertEqual(request.call_count, 1)
                for size, digest in [(len(payload)-1, sha), (len(payload), "0"*64)]:
                    with self.assertRaises(ValueError):
                        weights.fetch(root, file.name, size, digest)
                self.assertEqual(request.call_count, 1)

    def test_disk_preflight_only_charges_remaining_bytes(self):
        with TemporaryDirectory() as tmp, patch.dict(weights.SPEC, {
            "files": {"a.bin": (8, "unused"), "b": (4, "unused")}
        }):
            root = Path(tmp)
            self.assertEqual(weights.remaining_bytes(root), 12)
            (root / "a.bin.part").write_bytes(b"abc")
            (root / "b").write_bytes(b"done")
            self.assertEqual(weights.remaining_bytes(root), 5)
            (root / "a.bin.part").write_bytes(b"12345678")
            self.assertEqual(weights.remaining_bytes(root), 0)
            (root / "a.bin.part").write_bytes(b"123456789")
            with self.assertRaisesRegex(ValueError, "partial"):
                weights.remaining_bytes(root)

    def test_incorrect_range_cannot_append(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            part = root / "test.part"
            part.write_bytes(b"ab")
            with patch.object(weights.urllib.request, "urlopen") as request:
                response = request.return_value.__enter__.return_value
                response.geturl.return_value = "https://example.invalid/ignored"
                response.status = 200
                with self.assertRaisesRegex(ValueError, "Resume"):
                    weights.fetch(root, "test", 3, "0"*64)
                self.assertEqual(part.read_bytes(), b"ab")


if __name__ == "__main__":
    unittest.main()
