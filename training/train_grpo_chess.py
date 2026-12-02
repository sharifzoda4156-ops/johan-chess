"""Phase 3 GRPO RL fine-tuning with deterministic python-chess verification rewards.

Runs TRL GRPOTrainer on top of the Phase 2 SFT checkpoint, penalizing illegal SAN moves,
invented pieces/squares, before/after marker contradictions, and Socratic spoilers.

Usage (Kaggle / Colab GPU):
    python3 training/train_grpo_chess.py \
      --dataset training/data/annotated_sft.jsonl \
      --model outputs/johan-coach-sft/lora \
      --out outputs/johan-coach-grpo \
      --export-gguf q4_k_m
"""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from typing import Any

from rewards import combined_reward


def load_grpo_prompts(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            obj = json.loads(line)
            msgs = obj.get("messages") or []
            meta = obj.get("meta") or {}
            if len(msgs) < 2 or not meta.get("fen"):
                continue
            prompt_msgs = [m for m in msgs if m.get("role") != "assistant"]
            rows.append({"prompt": prompt_msgs, "meta": meta})
    if not rows:
        raise ValueError(f"No GRPO prompt rows with meta.fen found in {path}")
    return rows


def grpo_chess_reward_fn(completions: list[Any], meta: list[dict[str, Any]], **_: Any) -> list[float]:
    """TRL GRPOTrainer-compatible batch reward callback backed by `training/rewards.py`."""
    scores: list[float] = []
    for comp, m in zip(completions, meta):
        if isinstance(comp, list) and comp and isinstance(comp[-1], dict):
            text = str(comp[-1].get("content", ""))
        else:
            text = str(comp or "")
        scores.append(combined_reward(text, m))
    return scores


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def build_arg_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Run GRPO anti-hallucination RL for Johan Chess Coach.")
    p.add_argument("--dataset", type=Path, required=True, help="JSONL with {messages, meta:{fen,...}}.")
    p.add_argument("--model", type=str, required=True, help="Base or Phase-2 SFT LoRA path.")
    p.add_argument("--out", type=Path, default=Path("outputs/johan-coach-grpo"))
    p.add_argument("--max-seq-length", type=int, default=4096)
    p.add_argument("--num-generations", type=int, default=4)
    p.add_argument("--max-steps", type=int, default=300)
    p.add_argument("--lr", type=float, default=5e-6)
    p.add_argument("--export-gguf", type=str, default="q4_k_m")
    return p


def main() -> None:
    args = build_arg_parser().parse_args()
    rows = load_grpo_prompts(args.dataset)
    print(f"Loaded {len(rows)} GRPO prompt positions from {args.dataset}")

    from datasets import Dataset
    from trl import GRPOConfig, GRPOTrainer
    from unsloth import FastLanguageModel

    model, tokenizer = FastLanguageModel.from_pretrained(
        model_name=args.model,
        max_seq_length=args.max_seq_length,
        dtype=None,
        load_in_4bit=True,
    )

    ds = Dataset.from_list(rows)
    trainer = GRPOTrainer(
        model=model,
        processing_class=tokenizer,
        reward_funcs=[grpo_chess_reward_fn],
        train_dataset=ds,
        args=GRPOConfig(
            output_dir=str(args.out),
            learning_rate=args.lr,
            per_device_train_batch_size=1,
            gradient_accumulation_steps=4,
            num_generations=args.num_generations,
            max_prompt_length=2048,
            max_completion_length=768,
            max_steps=args.max_steps,
            logging_steps=5,
            save_steps=100,
            fp16=True,
            optim="adamw_8bit",
            seed=42,
        ),
    )

    trainer.train()
    args.out.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(str(args.out / "lora"))
    tokenizer.save_pretrained(str(args.out / "lora"))

    if args.export_gguf:
        gguf_dir = args.out / "gguf"
        model.save_pretrained_gguf(str(gguf_dir), tokenizer, quantization_method=args.export_gguf)
        manifest = {}
        for gguf_file in sorted(gguf_dir.glob("*.gguf")):
            digest = sha256_file(gguf_file)
            manifest[gguf_file.name] = digest
            print(f"GGUF: {gguf_file.name}  sha256={digest}")
        (gguf_dir / "SHA256SUMS.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
