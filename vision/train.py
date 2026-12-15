"""Train a local UI detector and evaluate its best checkpoint on held-out sessions."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
from unittest.mock import patch

if __package__:
    from .evaluate import load_split, validate
else:
    from evaluate import load_split, validate


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", required=True, type=Path, help="exported local data.yaml")
    parser.add_argument("--output", required=True, type=Path, help="new run directory")
    parser.add_argument("--weights", type=Path, help="optional trusted local detector .pt")
    parser.add_argument("--evaluate-only", action="store_true", help="validate --weights on this snapshot")
    parser.add_argument("--epochs", type=int, default=30)
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--batch", type=int, default=4)
    parser.add_argument("--device", default="auto", help="auto, cpu or one CUDA device index")
    parser.add_argument("--workers", type=int, default=0)
    parser.add_argument("--seed", type=int, default=17)
    parser.add_argument("--confidence", type=float, default=0.25, help="operating point for error review")
    args = parser.parse_args()
    if args.epochs < 1 or args.batch < 1 or args.imgsz < 32 or args.imgsz % 32 or args.workers < 0:
        parser.error("epochs/batch must be positive, imgsz divisible by 32, and workers nonnegative")
    if not 0.001 <= args.confidence <= 1 or args.seed < 0:
        parser.error("confidence must be in [0.001,1] and seed nonnegative")
    if args.device not in ("auto", "cpu") and not args.device.isnumeric():
        parser.error("choose a single local device: auto, cpu or a CUDA index")
    if args.evaluate_only and not args.weights:
        parser.error("--evaluate-only requires --weights")
    if args.weights and (not args.weights.is_file() or args.weights.suffix.lower() != ".pt"):
        parser.error("--weights requires an existing local .pt checkpoint")
    return args


def names_list(names):
    if isinstance(names, dict):
        ordered = {int(key): value for key, value in names.items()}
        names = [ordered[i] for i in range(len(ordered))]
    if not isinstance(names, list) or not names or not all(isinstance(s, str) and s.strip() for s in names):
        raise ValueError("类别表缺失或无效。")
    if len(set(names)) != len(names):
        raise ValueError("类别表存在重复名称。")
    return names


def offline_yolo(out):
    os.environ.update({"YOLO_OFFLINE": "true", "YOLO_AUTOINSTALL": "false", "WANDB_MODE": "disabled",
                       "YOLO_CONFIG_DIR": str(out / "local_config"), "MPLBACKEND": "Agg"})
    from ultralytics import YOLO, __version__, settings
    integrations = ("sync", "hub", "platform", "clearml", "comet", "dvc", "mlflow", "neptune",
                    "raytune", "tensorboard", "wandb")
    settings.update({key: False for key in integrations if key in settings})
    return YOLO, __version__


def main():
    args = parse_args()
    import yaml
    import torch

    data = args.data.resolve(strict=True)
    config = yaml.safe_load(data.read_text(encoding="utf-8"))
    root = (data.parent / config.get("path", ".")).resolve(strict=True)
    if config.get("train") != "images/train" or config.get("val") != "images/val":
        raise ValueError("请使用本地导出的 images/train 和 images/val 数据集。")
    names = names_list(config["names"])
    du = names == ["door", "enemy", "chest", "entity"]
    train_items, train_hash = load_split(root, "train", len(names))
    val_items, val_hash = load_split(root, "val", len(names))

    device = ("0" if torch.cuda.is_available() else "cpu") if args.device == "auto" else args.device
    if device != "cpu" and int(device) >= torch.cuda.device_count():
        raise ValueError("当前 PyTorch 环境未找到指定 CUDA 设备。")
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=False)
    YOLO, __version__ = offline_yolo(out)

    # Rebase YAML paths for the trainer, excluding any dataset download directives.
    local_data = out / "dataset.yaml"
    local_data.write_text(yaml.safe_dump({"path": root.as_posix(), "train": "images/train",
                                          "val": "images/val", "names": names},
                                         allow_unicode=True, sort_keys=False), encoding="utf-8")
    initial = str(args.weights.resolve()) if args.weights else "yolo11n.yaml"
    if args.evaluate_only:
        checkpoint = args.weights.resolve()
    else:
        model = YOLO(initial, task="detect")
        if model.task != "detect":
            raise ValueError("请提供目标检测模型权重。")
        # Dataset validation otherwise downloads an unused font even with
        # YOLO_OFFLINE set and plots disabled. Keep this scoped to training.
        with patch("ultralytics.data.utils.check_font", return_value=None, create=True):
            model.train(data=str(local_data), project=str(out.parent), name=out.name, exist_ok=True,
                        epochs=args.epochs, imgsz=args.imgsz, batch=args.batch, workers=args.workers,
                        device=device, seed=args.seed, deterministic=True, pretrained=bool(args.weights),
                        optimizer="AdamW", lr0=0.001, warmup_epochs=min(3.0, args.epochs / 10),
                        amp=False, plots=False, val=True, save=True, cache="ram" if du else False,
                        fliplr=0.5 if du else 0, flipud=0, mosaic=0.35 if du else 0, mixup=0, degrees=0,
                        translate=0.12 if du else 0.04, scale=0.38 if du else 0.15,
                        hsv_h=0.01, hsv_s=0.15, hsv_v=0.15)
        checkpoint = out / "weights" / "best.pt"
    model = YOLO(str(checkpoint.resolve(strict=True)), task="detect")
    if model.task != "detect" or names_list(model.names) != names:
        raise ValueError("权重的任务类型或类别表与验证快照不一致。")
    report = validate(model, val_items, names, out, imgsz=args.imgsz, device=device, threshold=args.confidence)
    report.update({
        "train_images": len(train_items), "train_support": {
            name: sum(box["class"] == cid for item in train_items for box in item["truth"])
            for cid, name in enumerate(names)
        },
        "dataset": str(data), "train_sha256": train_hash, "val_sha256": val_hash,
        "checkpoint": str(checkpoint.relative_to(out)) if checkpoint.is_relative_to(out) else str(checkpoint),
        "checkpoint_sha256": hashlib.sha256(checkpoint.read_bytes()).hexdigest(),
        "initialization": initial, "evaluation_only": args.evaluate_only, "seed": args.seed,
        "imgsz": args.imgsz, "device": device, "epochs_requested": None if args.evaluate_only else args.epochs,
        "environment": {"python": platform.python_version(), "ultralytics": __version__, "torch": str(torch.__version__),
                        "cuda": torch.version.cuda, "gpu": torch.cuda.get_device_name(int(device)) if device != "cpu" else None},
        "scope": "仅评估导出时留出的已审核截图。训练中的最佳权重选择也使用此验证集。"
                 "样本少或缺少不同日期、分辨率、遮挡状态时，需要用新会话继续检验。"
    })
    result = out / "validation_report.json"
    result.write_text(json.dumps(report, indent=2, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    print(f"Report: {result}")


if __name__ == "__main__":
    main()
