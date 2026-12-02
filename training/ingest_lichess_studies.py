"""Ingest annotated public Lichess Studies into JSONL with comments, arrows, highlights, and FEN per ply.

Usage:
    python3 training/ingest_lichess_studies.py --study-id AbCdEfGh --out training/data/lichess_studies.jsonl
    python3 training/ingest_lichess_studies.py --local-pgn study.pgn --out training/data/lichess_studies.jsonl
"""

from __future__ import annotations

import argparse
import io
import json
import os
import re
import time
from pathlib import Path
from typing import Any

import chess.pgn

CSL_RE = re.compile(r"\[%csl\s+([^\]]+)\]")
CAL_RE = re.compile(r"\[%cal\s+([^\]]+)\]")
EVAL_RE = re.compile(r"\[%eval\s+([^\]]+)\]")
CMD_TAG_RE = re.compile(r"\[%[a-zA-Z]+\s+[^\]]*\]")


def parse_comment_metadata(raw_comment: str) -> dict[str, Any]:
    """Split a PGN comment into clean prose text plus [%csl] highlights, [%cal] arrows, and [%eval]."""
    text = raw_comment or ""
    highlights = [
        item.strip()
        for match in CSL_RE.findall(text)
        for item in match.split(",")
        if item.strip()
    ]
    arrows = [
        item.strip()
        for match in CAL_RE.findall(text)
        for item in match.split(",")
        if item.strip()
    ]
    evals = [m.strip() for m in EVAL_RE.findall(text)]
    clean_text = re.sub(r"\s+", " ", CMD_TAG_RE.sub(" ", text)).strip()
    return {
        "text": clean_text,
        "highlights": highlights,
        "arrows": arrows,
        "eval": evals[-1] if evals else None,
    }


def parse_study_pgn(pgn_text: str, *, study_id: str = "local") -> list[dict[str, Any]]:
    """Parse all chapters of a multi-game Lichess study PGN into annotated position records."""
    stream = io.StringIO(pgn_text)
    records: list[dict[str, Any]] = []
    chapter_idx = 0

    while True:
        game = chess.pgn.read_game(stream)
        if game is None:
            break
        chapter_idx += 1
        headers = dict(game.headers)
        event = headers.get("Event", f"Study {study_id} Chapter {chapter_idx}")
        board = game.board()
        start_fen = board.fen()

        ply = 0
        node = game
        while node.variations:
            next_node = node.variation(0)
            move = next_node.move
            fen_before = board.fen()
            san = board.san(move)
            uci = move.uci()
            board.push(move)
            fen_after = board.fen()
            ply += 1

            meta = parse_comment_metadata(next_node.comment)
            if meta["text"]:
                records.append(
                    {
                        "id": f"study_{study_id}_ch{chapter_idx}_p{ply}",
                        "source": f"lichess_study:{study_id}",
                        "event": event,
                        "ply": ply,
                        "start_fen": start_fen,
                        "fen_before": fen_before,
                        "fen_after": fen_after,
                        "san": san,
                        "uci": uci,
                        "nags": sorted(next_node.nags),
                        "comment": meta["text"],
                        "highlights": meta["highlights"],
                        "arrows": meta["arrows"],
                        "eval": meta["eval"],
                    }
                )
            node = next_node
    return records


def fetch_study_pgn(study_id: str, token: str | None = None, timeout: int = 30) -> str:
    import requests

    url = f"https://lichess.org/api/study/{study_id}.pgn?comments=true&variations=false&clocks=false"
    headers = {
        "Accept": "application/x-chess-pgn",
        "User-Agent": "JohanChess-Training/0.3 (+https://github.com/sharifzoda4156-ops/johan-chess)",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    resp = requests.get(url, headers=headers, timeout=timeout)
    resp.raise_for_status()
    return resp.text


def main() -> None:
    parser = argparse.ArgumentParser(description="Ingest public Lichess studies into JSONL.")
    parser.add_argument("--study-id", action="append", default=[], help="Public 8-char Lichess study ID (repeatable).")
    parser.add_argument("--local-pgn", type=Path, default=None, help="Parse a local study PGN file offline.")
    parser.add_argument("--out", type=Path, default=Path("training/data/lichess_studies.jsonl"))
    args = parser.parse_args()

    token = os.environ.get("LICHESS_TOKEN")
    records: list[dict[str, Any]] = []

    if args.local_pgn:
        pgn_text = args.local_pgn.read_text(encoding="utf-8", errors="ignore")
        records.extend(parse_study_pgn(pgn_text, study_id=args.local_pgn.stem))

    for i, sid in enumerate(args.study_id):
        if i > 0:
            time.sleep(1.2)
        print(f"Fetching Lichess study {sid}...")
        pgn_text = fetch_study_pgn(sid, token=token)
        recs = parse_study_pgn(pgn_text, study_id=sid)
        print(f"  -> {len(recs)} annotated positions")
        records.extend(recs)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("w", encoding="utf-8") as fh:
        for rec in records:
            fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
    print(f"Saved {len(records)} annotated study positions -> {args.out}")


if __name__ == "__main__":
    main()
