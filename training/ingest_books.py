"""Ingest Public Domain chess classics (Project Gutenberg) and CC-BY-SA Wikibooks into JSONL.

Converts classic English descriptive notation (1. P-K4 P-K4 2. Kt-KB3 QKt-B3) into
canonical SAN, UCI, and exact FEN per ply via `descriptive_to_san.py`.

Usage:
    python3 training/ingest_books.py --out training/data/books.jsonl
    python3 training/ingest_books.py --local-file my_book.txt --title "Chess Fundamentals" --out out.jsonl
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

from descriptive_to_san import convert_descriptive_sequence, tokenize_descriptive_moves

PUBLIC_DOMAIN_BOOKS = [
    {
        "id": "gutenberg_33870",
        "title": "Chess Fundamentals",
        "author": "Jose Raul Capablanca",
        "license": "Public Domain (Project Gutenberg #33870)",
        "url": "https://www.gutenberg.org/cache/epub/33870/pg33870.txt",
    },
    {
        "id": "gutenberg_5614",
        "title": "Chess Strategy",
        "author": "Edward Lasker",
        "license": "Public Domain (Project Gutenberg #5614)",
        "url": "https://www.gutenberg.org/cache/epub/5614/pg5614.txt",
    },
    {
        "id": "gutenberg_4902",
        "title": "Chess and Checkers: The Way to Mastership",
        "author": "Edward Lasker",
        "license": "Public Domain (Project Gutenberg #4902)",
        "url": "https://www.gutenberg.org/cache/epub/4902/pg4902.txt",
    },
]

# Heuristic matcher for blocks starting with "1. P-K4" or "1. e4"
GAME_BLOCK_RE = re.compile(
    r"(?:^|\n)(1\.\s*(?:P-[KQ][1-8]|Kt-[KQ]?[BNR]?[1-8]|N-[KQ]?[BNR]?[1-8]|[a-h][34]|N[fc][36])[\s\S]{10,1800}?)(?=\n\s*\n\s*[A-Z][a-z]{3,}|\Z)"
)


def extract_book_segments(
    raw_text: str,
    *,
    source_id: str,
    title: str,
    author: str,
    license_name: str,
) -> list[dict[str, Any]]:
    """Extract legal descriptive/algebraic move sequences and nearby commentary from raw book text."""
    records: list[dict[str, Any]] = []
    text = raw_text.replace("\r\n", "\n")

    for idx, match in enumerate(GAME_BLOCK_RE.finditer(text)):
        snippet = match.group(1).strip()
        # Capture immediately following commentary paragraph (up to 600 chars) if present.
        tail = text[match.end() : match.end() + 700].strip()
        commentary = tail.split("\n\n", 1)[0].strip() if tail else ""
        commentary = re.sub(r"\s+", " ", commentary)[:600]

        tokens = tokenize_descriptive_moves(snippet)
        if len(tokens) < 4:
            continue

        # Convert longest valid prefix so partial noisy OCR tails don't discard valid lines.
        converted = []
        prefix_tokens: list[str] = []
        for tok in tokens[:80]:
            prefix_tokens.append(tok)
            try:
                converted = convert_descriptive_sequence(prefix_tokens)
            except ValueError:
                prefix_tokens.pop()
                break

        if len(converted) < 4:
            continue

        records.append(
            {
                "id": f"{source_id}_seg_{idx}",
                "source": source_id,
                "title": title,
                "author": author,
                "license": license_name,
                "moves_san": [m.san for m in converted],
                "moves_uci": [m.uci for m in converted],
                "final_fen": converted[-1].fen_after,
                "positions": [
                    {
                        "ply": m.ply,
                        "descriptive": m.descriptive,
                        "san": m.san,
                        "uci": m.uci,
                        "fen_before": m.fen_before,
                        "fen_after": m.fen_after,
                    }
                    for m in converted
                ],
                "commentary": commentary,
            }
        )
    return records


def download_text(url: str, timeout: int = 30) -> str:
    import requests

    resp = requests.get(
        url,
        headers={"User-Agent": "JohanChess-Training/0.3 (+https://github.com/sharifzoda4156-ops/johan-chess)"},
        timeout=timeout,
    )
    resp.raise_for_status()
    resp.encoding = resp.encoding or "utf-8"
    return resp.text


def main() -> None:
    parser = argparse.ArgumentParser(description="Ingest Public Domain chess books to JSONL.")
    parser.add_argument("--out", type=Path, default=Path("training/data/books.jsonl"))
    parser.add_argument("--local-file", type=Path, default=None, help="Parse a local text file instead of downloading.")
    parser.add_argument("--title", type=str, default="Local Chess Book")
    parser.add_argument("--author", type=str, default="Unknown")
    parser.add_argument("--license", type=str, default="Public Domain")
    args = parser.parse_args()

    all_records: list[dict[str, Any]] = []
    if args.local_file:
        raw = args.local_file.read_text(encoding="utf-8", errors="ignore")
        all_records.extend(
            extract_book_segments(
                raw,
                source_id=args.local_file.stem,
                title=args.title,
                author=args.author,
                license_name=args.license,
            )
        )
    else:
        for book in PUBLIC_DOMAIN_BOOKS:
            print(f"Downloading {book['title']} ({book['url']})...")
            raw = download_text(book["url"])
            segs = extract_book_segments(
                raw,
                source_id=book["id"],
                title=book["title"],
                author=book["author"],
                license_name=book["license"],
            )
            print(f"  -> extracted {len(segs)} verified move segments")
            all_records.extend(segs)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("w", encoding="utf-8") as fh:
        for rec in all_records:
            fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
    print(f"Saved {len(all_records)} book segments -> {args.out}")


if __name__ == "__main__":
    main()
