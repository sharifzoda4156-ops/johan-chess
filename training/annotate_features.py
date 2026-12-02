"""Deterministic board-feature extractor + Stockfish annotator + Johan Chess SFT dialogue builder.

Enriches positions from books or Lichess studies with grounded facts (material balance,
phase, hanging pieces, pins to king, isolated/doubled/passed pawns, open files, optional
Stockfish MultiPV) and formats ChatML/tool-calling training dialogues matching Johan Chess's
exact [[played:N]] / [[pv:N]] / [[board:N]] and Socratic coaching protocol.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import chess
import chess.engine

PIECE_VALUES = {
    chess.PAWN: 1,
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
    chess.KING: 0,
}

SYSTEM_PROMPT_COACH = (
    "Ты — шахматный тренер Johan Chess. Объясняй коротко, по-русски и строго по фактам "
    "из инструментов Stockfish, Maia и анализатора позиции. Не выдумывай ходы и фигуры: "
    "ссылайся на сыгранные ходы через [[played:N]], на лучшие линии через [[pv:N]], "
    "а ключевые позиции показывай через [[board:N]] (не более 3). В memory_update пиши "
    "только общие шаблоны ошибок без шахматной нотации."
)


def extract_position_features(board: chess.Board) -> dict[str, Any]:
    """Compute deterministic tactical and structural features directly from `chess.Board`."""
    white_mat = 0
    black_mat = 0
    non_pawn_mat = 0
    hanging: dict[str, list[str]] = {"white": [], "black": []}
    pins: dict[str, list[str]] = {"white": [], "black": []}

    for sq, piece in board.piece_map().items():
        val = PIECE_VALUES[piece.piece_type]
        if piece.color == chess.WHITE:
            white_mat += val
        else:
            black_mat += val
        if piece.piece_type not in (chess.PAWN, chess.KING):
            non_pawn_mat += val

        side_key = "white" if piece.color == chess.WHITE else "black"
        sq_name = chess.square_name(sq)

        if piece.piece_type != chess.KING:
            attackers = len(board.attackers(not piece.color, sq))
            defenders = len(board.attackers(piece.color, sq))
            if attackers > 0 and attackers > defenders:
                hanging[side_key].append(f"{piece.symbol().upper()}@{sq_name}")
            if board.is_pinned(piece.color, sq):
                pins[side_key].append(f"{piece.symbol().upper()}@{sq_name}")

    # Pawn structure: isolated, doubled, passed pawns, open files.
    pawns_by_file: dict[bool, dict[int, list[int]]] = {
        chess.WHITE: {f: [] for f in range(8)},
        chess.BLACK: {f: [] for f in range(8)},
    }
    for sq in board.pieces(chess.PAWN, chess.WHITE):
        pawns_by_file[chess.WHITE][chess.square_file(sq)].append(chess.square_rank(sq))
    for sq in board.pieces(chess.PAWN, chess.BLACK):
        pawns_by_file[chess.BLACK][chess.square_file(sq)].append(chess.square_rank(sq))

    isolated: dict[str, list[str]] = {"white": [], "black": []}
    doubled: dict[str, list[str]] = {"white": [], "black": []}
    passed: dict[str, list[str]] = {"white": [], "black": []}
    open_files: list[str] = []

    for f in range(8):
        file_char = chess.FILE_NAMES[f]
        if not pawns_by_file[chess.WHITE][f] and not pawns_by_file[chess.BLACK][f]:
            open_files.append(file_char)
        for color, key in ((chess.WHITE, "white"), (chess.BLACK, "black")):
            ranks = pawns_by_file[color][f]
            if len(ranks) > 1:
                doubled[key].append(file_char)
            adj_has_friendly = any(
                pawns_by_file[color][nf] for nf in (f - 1, f + 1) if 0 <= nf < 8
            )
            for r in ranks:
                sq_name = f"{file_char}{r + 1}"
                if not adj_has_friendly:
                    isolated[key].append(sq_name)
                enemy = not color
                blocked_ahead = False
                for nf in (f - 1, f, f + 1):
                    if 0 <= nf < 8:
                        for er in pawns_by_file[enemy][nf]:
                            if (color == chess.WHITE and er > r) or (color == chess.BLACK and er < r):
                                blocked_ahead = True
                if not blocked_ahead:
                    passed[key].append(sq_name)

    if non_pawn_mat <= 24:
        phase = "endgame"
    elif board.fullmove_number <= 10:
        phase = "opening"
    else:
        phase = "middlegame"

    return {
        "fen": board.fen(),
        "turn": "white" if board.turn == chess.WHITE else "black",
        "fullmove": board.fullmove_number,
        "phase": phase,
        "in_check": board.is_check(),
        "material_balance_white": white_mat - black_mat,
        "hanging": hanging,
        "pins": pins,
        "isolated_pawns": isolated,
        "doubled_pawn_files": doubled,
        "passed_pawns": passed,
        "open_files": open_files,
    }


def build_training_example(
    *,
    fen: str,
    played_san: str,
    best_san: str,
    ply: int,
    explanation_ru: str,
    socratic_mode: bool = False,
    engine_eval_cp: int | None = None,
) -> dict[str, Any]:
    """Format a verified position + coaching explanation into Johan Chess ChatML SFT JSON."""
    board = chess.Board(fen)
    features = extract_position_features(board)
    facts_payload = {
        "ply": ply,
        "played": played_san,
        "best": best_san,
        "eval_cp": engine_eval_cp,
        "features": features,
    }
    if socratic_mode:
        user_msg = (
            f"Дай подсказку без спойлера лучшего хода для позиции (ход #{ply + 1}).\n"
            f"Факты: {json.dumps(facts_payload, ensure_ascii=False)}"
        )
    else:
        user_msg = (
            f"Разбери ход [[played:{ply}]] и объясни, почему сильнее [[pv:{ply}]].\n"
            f"Факты: {json.dumps(facts_payload, ensure_ascii=False)}"
        )

    return {
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT_COACH},
            {"role": "user", "content": user_msg},
            {"role": "assistant", "content": explanation_ru},
        ],
        "meta": {
            "fen": fen,
            "ply": ply,
            "total_plies": ply + 1,
            "played_san": played_san,
            "best_san": best_san,
            "allowed_sans": [played_san, best_san],
            "socratic_mode": socratic_mode,
        },
    }


def evaluate_with_stockfish(
    fen: str, engine: chess.engine.SimpleEngine, depth: int = 14, multipv: int = 2
) -> dict[str, Any]:
    board = chess.Board(fen)
    infos = engine.analyse(board, chess.engine.Limit(depth=depth), multipv=multipv)
    lines = []
    for info in infos:
        pv = info.get("pv") or []
        score = info["score"].white()
        cp = score.score(mate_score=10000)
        lines.append(
            {
                "eval_cp": cp,
                "best_san": board.san(pv[0]) if pv else "",
                "pv_uci": [m.uci() for m in pv[:6]],
            }
        )
    return {"lines": lines}


def main() -> None:
    parser = argparse.ArgumentParser(description="Annotate positions with board features (+ optional Stockfish).")
    parser.add_argument("--input", type=Path, required=True, help="Input JSONL from ingest_lichess_studies.py or ingest_books.py")
    parser.add_argument("--out", type=Path, default=Path("training/data/annotated_sft.jsonl"))
    parser.add_argument("--stockfish", type=str, default=None, help="Optional path to Stockfish binary for MultiPV eval.")
    parser.add_argument("--depth", type=int, default=14)
    parser.add_argument("--limit", type=int, default=5000)
    args = parser.parse_args()

    engine = chess.engine.SimpleEngine.popen_uci(args.stockfish) if args.stockfish else None
    count = 0
    args.out.parent.mkdir(parents=True, exist_ok=True)
    try:
        with args.input.open("r", encoding="utf-8") as src, args.out.open("w", encoding="utf-8") as dst:
            for line in src:
                if count >= args.limit:
                    break
                row = json.loads(line)
                fen = row.get("fen_before") or row.get("final_fen")
                if not fen:
                    continue
                board = chess.Board(fen)
                features = extract_position_features(board)
                sf_data = evaluate_with_stockfish(fen, engine, depth=args.depth) if engine else None
                best_san = (
                    sf_data["lines"][0]["best_san"]
                    if sf_data and sf_data["lines"]
                    else row.get("san", "")
                )
                cp = sf_data["lines"][0]["eval_cp"] if sf_data and sf_data["lines"] else None
                comment = row.get("comment") or row.get("commentary") or ""
                if not comment:
                    continue
                ply = max(0, int(row.get("ply", 1)) - 1)
                example = build_training_example(
                    fen=fen,
                    played_san=row.get("san", best_san),
                    best_san=best_san,
                    ply=ply,
                    explanation_ru=comment,
                    engine_eval_cp=cp,
                )
                example["features"] = features
                if sf_data:
                    example["stockfish"] = sf_data
                dst.write(json.dumps(example, ensure_ascii=False) + "\n")
                count += 1
    finally:
        if engine:
            engine.quit()
    print(f"Annotated {count} examples -> {args.out}")


if __name__ == "__main__":
    main()
