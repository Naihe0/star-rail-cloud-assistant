"""Review pending screenshots locally with Tk. Run python vision/review.py --help."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import sqlite3
import sys

from PIL import Image

if __package__:
    from . import dataset
else:
    import dataset


def fit_image(image_size, canvas_size):
    """Rectangle (left, top, width, height) occupied by the displayed image."""
    iw, ih = image_size
    cw, ch = canvas_size
    scale = min(cw / iw, ch / ih)
    w, h = max(1, round(iw * scale)), max(1, round(ih * scale))
    return (cw - w) // 2, (ch - h) // 2, w, h


def suggested_queue(data, summary, limit):
    """Show model proposals on current, still-unreviewed frames only."""
    if limit < 1:
        raise ValueError("审核数量至少为 1。")
    pending = {r["id"]: r for r in dataset.inventory(data) if r["boxes"] is None}
    suggestions = json.loads(summary.read_text(encoding="utf-8"))
    names = dataset.class_names()
    items = []
    for row in suggestions["items"]:
        item = pending.pop(row["id"], None)
        if item is None:
            continue
        boxes = []
        for prediction in row["proposals"]:
            if prediction["class"] != 0 or names != ["stellar_jade_icon"]:
                raise ValueError("候选框与当前类别表不匹配。")
            left, top, right, bottom = prediction["xyxy"]
            boxes.append([names[0], (left + right) / 2, (top + bottom) / 2, right - left, bottom - top])
        item["draft"] = dataset.normalize_boxes(boxes, names)
        item["path"] = str(dataset.image_path(data, item["id"]))
        items.append(item)
        if len(items) >= limit:
            break
    return items


class Reviewer:
    def __init__(self, root, data, items, names):
        import tkinter as tk
        from tkinter import ttk
        from PIL import ImageTk

        self.root, self.data, self.items = root, data, items
        self.photo_class = ImageTk.PhotoImage
        self.index = 0
        self.boxes = []
        self.anchor = None
        self.rect = None
        self.image = None
        self.completed = 0
        self.failure = None
        root.title("星穹铁道 · 本地截图标注")
        root.geometry("1060x700")
        root.minsize(620, 370)
        self.status = tk.StringVar()
        ttk.Label(root, textvariable=self.status, padding=(8, 6)).pack(anchor="w")
        self.canvas = tk.Canvas(root, background="#202020", highlightthickness=0, cursor="crosshair")
        self.canvas.pack(expand=True, fill="both")
        bar = ttk.Frame(root, padding=8)
        bar.pack(fill="x")
        self.label = tk.StringVar(value=names[0])
        ttk.Combobox(bar, textvariable=self.label, values=names, state="readonly", width=21).pack(side="left")
        for title, command in [
            ("撤销上一个框", self.undo), ("保存标注", self.save),
            ("确认为无目标", self.negative), ("暂时跳过", self.skip),
        ]:
            ttk.Button(bar, text=title, command=command).pack(side="left", padx=3)
        ttk.Label(root, text="拖动框选每一个可见目标。跳过的图片会保留在待审核队列。", padding=(8, 4)).pack(anchor="w")
        self.canvas.bind("<Configure>", self.resize)
        self.canvas.bind("<ButtonPress-1>", self.press)
        self.canvas.bind("<B1-Motion>", self.drag)
        self.canvas.bind("<ButtonRelease-1>", self.release)
        root.bind("<Control-z>", lambda _: self.undo())
        root.bind("<Control-s>", lambda _: self.save())
        root.protocol("WM_DELETE_WINDOW", self.close)
        self.load()

    def load(self):
        if self.index >= len(self.items):
            self.root.destroy()
            return
        item = self.items[self.index]
        self.boxes = item.get("draft", []).copy()
        self.anchor = self.rect = None
        self.image = None
        self.canvas.delete("all")
        try:
            raw = Path(item["path"]).read_bytes()
            if hashlib.sha256(raw).hexdigest() != item["id"]:
                raise ValueError("截图内容与样本索引不一致。")
            with Image.open(io.BytesIO(raw)) as source:
                if source.size != (item["width"], item["height"]):
                    raise ValueError("截图尺寸与样本索引不一致。")
                self.image = source.convert("RGB")
        except (OSError, ValueError) as error:
            self.failure = str(error)
            self.root.destroy()
            return
        hint = "    预填框待确认，请核对整图并补框或撤销" if self.boxes else ""
        self.status.set(f"{self.index + 1}/{len(self.items)}    {' · '.join(item['sessions'])}    {item['id'][:12]}{hint}")
        self.resize()

    def resize(self, _event=None):
        if self.image is None:
            return
        size = (self.canvas.winfo_width(), self.canvas.winfo_height())
        if min(size) <= 1:
            return
        self.rect = fit_image(self.image.size, size)
        left, top, w, h = self.rect
        self.photo = self.photo_class(self.image.resize((w, h), Image.Resampling.LANCZOS), master=self.root)
        self.canvas.delete("all")
        self.canvas.create_image(left, top, image=self.photo, anchor="nw")
        self.paint_boxes()

    def norm(self, event):
        left, top, w, h = self.rect
        return (event.x - left) / w, (event.y - top) / h

    def press(self, event):
        if not self.rect:
            return
        x, y = self.norm(event)
        self.anchor = (x, y) if 0 <= x <= 1 and 0 <= y <= 1 else None

    def bounds(self, event):
        x, y = self.norm(event)
        ax, ay = self.anchor
        x0, x1 = sorted((ax, min(1, max(0, x))))
        y0, y1 = sorted((ay, min(1, max(0, y))))
        return x0, y0, x1, y1

    def rectangle(self, bounds, color, tag):
        x0, y0, x1, y1 = bounds
        left, top, w, h = self.rect
        return self.canvas.create_rectangle(left + x0 * w, top + y0 * h, left + x1 * w, top + y1 * h,
                                            outline=color, width=2, tags=tag)

    def drag(self, event):
        if self.anchor is not None:
            self.canvas.delete("draft")
            self.rectangle(self.bounds(event), "#ffe056", "draft")

    def release(self, event):
        if self.anchor is None:
            return
        x0, y0, x1, y1 = self.bounds(event)
        self.anchor = None
        self.canvas.delete("draft")
        width, height = x1 - x0, y1 - y0
        if width * self.image.width >= 1 and height * self.image.height >= 1:
            box = [self.label.get(), (x0 + x1) / 2, (y0 + y1) / 2, width, height]
            if box not in self.boxes:
                self.boxes.append(box)
                self.paint_boxes()

    def paint_boxes(self):
        self.canvas.delete("box")
        for label, cx, cy, w, h in self.boxes:
            bounds = (cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2)
            item = self.rectangle(bounds, "#5afe8e", "box")
            x, y = self.canvas.coords(item)[:2]
            self.canvas.create_text(x, y, text=label, anchor="sw", fill="#5afe8e", tags="box")

    def undo(self):
        if self.boxes:
            self.boxes.pop()
            self.paint_boxes()

    def commit(self, boxes):
        from tkinter import messagebox
        try:
            dataset.annotate(self.data, self.items[self.index]["id"], boxes)
        except (ValueError, OSError, sqlite3.Error) as error:
            messagebox.showerror("未能保存标注", str(error), parent=self.root)
            return
        self.completed += 1
        self.advance()

    def save(self):
        from tkinter import messagebox
        if self.boxes:
            self.commit(self.boxes)
        else:
            messagebox.showinfo("空标注", "若截图中确实没有目标，请使用“确认为无目标”。", parent=self.root)

    def negative(self):
        from tkinter import messagebox
        if not self.boxes:
            self.commit([])
        else:
            messagebox.showinfo("已有标注", "请先撤销画面里的标注框，再确认无目标。", parent=self.root)

    def discard(self):
        from tkinter import messagebox
        if not self.boxes or self.boxes == self.items[self.index].get("draft"):
            return True
        return messagebox.askyesno("放弃当前画面的未保存标注？", "此图将继续保留在待审核队列中。", parent=self.root)

    def skip(self):
        if self.discard():
            self.advance()

    def close(self):
        if self.discard():
            self.root.destroy()

    def advance(self):
        self.index += 1
        self.load()


def main():
    parser = argparse.ArgumentParser(description="逐图标注本地待审核的截图。")
    parser.add_argument("--data", required=True, type=Path)
    parser.add_argument("--limit", type=int, default=40, help="每次打开的最大样本数")
    parser.add_argument("--suggestions", type=Path, help="仅审核 triage.py 生成的候选列表，加载可撤销的预填框")
    args = parser.parse_args()
    try:
        items = (suggested_queue(args.data, args.suggestions, args.limit) if args.suggestions
                 else dataset.overview(args.data, pending=True, limit=args.limit)["items"])
        if not items:
            print("本次审核范围内没有待审截图。")
            return 0
        names = dataset.class_names()
        import tkinter as tk
        try:
            root = tk.Tk()
        except tk.TclError as error:
            print(f"无法打开本地图形界面。请使用 dataset.py annotate。{error}", file=sys.stderr)
            return 2
        app = Reviewer(root, args.data, items, names)
        if app.failure is None:
            root.mainloop()
        if app.failure is not None:
            print(app.failure, file=sys.stderr)
            return 2
        print(f"本次已审核 {app.completed} 张。")
        return 0
    except (ImportError, OSError, ValueError, KeyError, TypeError, sqlite3.Error) as error:
        print(str(error), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
