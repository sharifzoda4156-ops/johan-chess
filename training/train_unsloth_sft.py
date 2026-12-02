"""Phase 2 Supervised Fine-Tuning (QLoRA / RsLoRA via Unsloth) for Johan Chess Coach.

Designed for free Kaggle 2xT4 (32 GB VRAM) or Colab/RunPod GPUs.
Default target: Qwen/Qwen3.5-9B (or Qwen/Qwen3.5-4B for lighter mobile/WebGPU builds).

Usage (Kaggle / Colab GPU):
    python3 training/train_unsloth_sft.py \
      --dataset training/data/annotated_sft.jsonl \
      --model Qwen/Qwen3.5-9B \
      --out outputs/johan-coach-sft \
      --export-gguf q4_k_m
"""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from typing import Any

TARGET_MODULES = [
    "q_proj",
    "k_proj",
    "v_proj",
    "o_proj",
    "gate_proj",
    "up_proj",
    "down_proj",
]


def load_jsonl_messages(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            obj = json.loads(line)
            if isinstance(obj.get("messages"), list) and len(obj["messages"]) >= 2:
                rows.append({"messages": obj["messages"]})
    if not rows:
        raise ValueError(f"No valid ChatML message rows found in {path}")
    return rows


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def build_arg_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Fine-tune Johan Chess Coach with Unsloth QLoRA SFT.")
    p.add_argument("--dataset", type=Path, required=True, help="Path to JSONL with {messages:[...]} rows.")
    p.add_argument("--model", type=str, default="Qwen/Qwen3.5-9B")
    p.add_argument("--out", type=Path, default=Path("outputs/johan-coach-sft"))
    p.add_argument("--max-seq-length", type=int, default=8192)
    p.add_argument("--lora-r", type=int, default=64)
    p.add_argument("--lora-alpha", type=int, default=128)
    p.add_argument("--epochs", type=float, default=2.0)
    p.add_argument("--batch-size", type=int, default=2)
    p.add_argument("--grad-accum", type=int, default=8)
    p.add_argument("--lr", type=float, default=2e-4)
    p.add_argument("--export-gguf", type=str, default=None, help="Optional GGUF quant (e.g., q4_k_m, q5_k_m).")
    return p


def main() -> None:
    args = build_arg_parser().parse_args()
    rows = load_jsonl_messages(args.dataset)
    print(f"Loaded {len(rows)} SFT dialogues from {args.dataset}")

    from datasets import Dataset
    from trl import SFTConfig, SFTTrainer
    from unsloth import FastLanguageModel

    model, tokenizer = FastLanguageModel.from_pretrained(
        model_name=args.model,
        max_seq_length=args.max_seq_length,
        dtype=None,
        load_in_4bit=True,
    )

    model = FastLanguageModel.get_peft_model(
        model,
        r=args.lora_r,
        lora_alpha=args.lora_alpha,
        lora_dropout=0.0,
        target_modules=TARGET_MODULES,
        use_rslora=True,
        use_gradient_checkpointing="unsloth",
        random_state=42,
    )

    def format_chat(example: dict[str, Any]) -> dict[str, str]:
        text = tokenizer.apply_chat_template(
            example["messages"],
            tokenize=False,
            add_generation_prompt=False,
        )
        return {"text": text}

    ds = Dataset.from_list(rows).map(format_chat, remove_columns=["messages"])

    trainer = SFTTrainer(
        model=model,
        tokenizer=tokenizer,
        train_dataset=ds,
        dataset_text_field="text",
        args=SFTConfig(
            output_dir=str(args.out),
            per_device_train_batch_size=args.batch_size,
            gradient_accumulation_steps=args.grad_accum,
            num_train_epochs=args.epochs,
            learning_rate=args.lr,
            warmup_ratio=0.05,
            lr_scheduler_type="cosine",
            logging_steps=10,
            save_strategy="epoch",
            bf16=False,
            fp16=True,
            optim="adamw_8bit",
            seed=42,
            max_seq_length=args.max_seq_length,
        ),
    )

    trainer.train()
    args.out.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(str(args.out / "lora"))
    tokenizer.save_pretrained(str(args.out / "lora"))
    print(f"Saved LoRA adapter -> {args.out / 'lora'}")

    if args.export_gguf:
        gguf_dir = args.out / "gguf"
        model.save_pretrained_gguf(str(gguf_dir), tokenizer, quantization_method=args.export_gguf)
        for gguf_file in sorted(gguf_dir.glob("*.gguf")):
            digest = sha256_file(gguf_file)
            print(f"GGUF: {gguf_file.name}  sha256={digest}")


if __name__ == "__main__":
    main()
