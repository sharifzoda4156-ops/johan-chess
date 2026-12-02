"""Convert classic English descriptive chess notation (Public Domain books) to canonical SAN/UCI + FEN.

Handles notation used in Project Gutenberg editions such as Capablanca's
"Chess Fundamentals" (#33870) and Edward Lasker's "Chess Strategy" (#5614), e.g.:
    1. P-K4 P-K4 2. Kt-KB3 QKt-B3 3. B-B4 B-B4 4. O-O Kt-B3
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Iterable, Optional

import chess

# Descriptive file names mapped to algebraic file indices (0='a' .. 7='h').
EXACT_FILES = {
    "QR": [0],
    "QKT": [1],
    "QN": [1],
    "QB": [2],
    "Q": [3],
    "K": [4],
    "KB": [5],
    "KKT": [6],
    "KN": [6],
    "KR": [7],
}

# Ambiguous shorthand file names (resolved against legal moves on the board).
SHORT_FILES = {
    "R": [0, 7],
    "KT": [1, 6],
    "N": [1, 6],
    "B": [2, 5],
}

PIECE_MAP = {
    "P": chess.PAWN,
    "KT": chess.KNIGHT,
    "N": chess.KNIGHT,
    "B": chess.BISHOP,
    "R": chess.ROOK,
    "Q": chess.QUEEN,
    "K": chess.KING,
}

# Side-qualified origin piece prefixes like QKt, KR, KB, QBP, KRP.
SIDE_PIECE_RE = re.compile(
    r"^(?P<wing>[QK])?(?P<piece>KT|N|B|R|Q|K|P)(?:\((?P<disamb>[^)]+)\))?$"
)

SQUARE_RE = re.compile(
    r"^(?P<file>QKT|KKT|QR|QN|QB|KR|KN|KB|KT|Q|K|R|N|B)(?P<rank>[1-8])$"
)


@dataclass(frozen=True)
class ConvertedMove:
    ply: int
    descriptive: str
    san: str
    uci: str
    fen_before: str
    fen_after: str


def _clean_token(token: str) -> str:
    t = token.strip()
    t = re.sub(r"[!?]+$", "", t)
    t = re.sub(r"(?:\+\+|#|ch\.?|check|mate|\+|e\.p\.?)$", "", t, flags=re.IGNORECASE)
    t = t.replace("—", "-").replace("–", "-").replace("×", "x").replace(":", "x")
    return t.strip()


def _parse_promotion(token: str) -> tuple[str, Optional[int]]:
    m = re.search(r"(?:=|\()([QRBN]|Kt)\)?$", token, flags=re.IGNORECASE)
    if not m:
        return token, None
    promo_code = m.group(1).upper()
    return token[: m.start()], PIECE_MAP.get(promo_code)


def _target_squares(spec: str, turn: chess.Color) -> list[int]:
    spec_u = spec.upper()
    m = SQUARE_RE.match(spec_u)
    if not m:
        return []
    file_key = m.group("file")
    rank_num = int(m.group("rank"))
    files = EXACT_FILES.get(file_key) or SHORT_FILES.get(file_key) or []
    alg_rank = (rank_num - 1) if turn == chess.WHITE else (8 - rank_num)
    return [chess.square(f, alg_rank) for f in files]


def _parse_piece_spec(spec: str) -> tuple[Optional[int], Optional[str], Optional[str], Optional[str]]:
    """Return (piece_type, wing_hint 'Q'|'K'|None, file_hint, parenthetical_disamb)."""
    s = spec.upper().strip()
    if s in ("QP", "KP", "QBP", "KBP", "QRP", "KRP", "QKTP", "KKTP", "QNP", "KNP", "BP", "RP", "KTP", "NP"):
        # Pawn qualified by file (e.g., QBP -> QB file pawn, QP -> d-file pawn).
        return chess.PAWN, None, s[:-1], None
    m = SIDE_PIECE_RE.match(s)
    if not m:
        return None, None, None, None
    return PIECE_MAP.get(m.group("piece")), m.group("wing"), None, m.group("disamb")


def _matches_from_hint(
    board: chess.Board,
    move: chess.Move,
    piece_type: int,
    wing: Optional[str],
    file_hint: Optional[str],
    disamb: Optional[str],
) -> bool:
    p = board.piece_at(move.from_square)
    if p is None or p.piece_type != piece_type or p.color != board.turn:
        return False
    from_file = chess.square_file(move.from_square)
    if file_hint:
        if file_hint in EXACT_FILES and from_file not in EXACT_FILES[file_hint]:
            return False
        if file_hint in SHORT_FILES and from_file not in SHORT_FILES[file_hint]:
            return False
    if wing == "Q" and from_file > 3:
        return False
    if wing == "K" and from_file < 4:
        return False
    if disamb:
        sq_candidates = _target_squares(disamb, board.turn)
        if sq_candidates and move.from_square not in sq_candidates:
            return False
        if not sq_candidates:
            d_u = disamb.upper()
            files = EXACT_FILES.get(d_u) or SHORT_FILES.get(d_u) or []
            if files and from_file not in files:
                return False
    return True


def descriptive_move_to_chess_move(board: chess.Board, raw_move: str) -> chess.Move:
    """Resolve a single descriptive move string against `board` into a legal `chess.Move`."""
    cleaned = _clean_token(raw_move)
    if not cleaned:
        raise ValueError(f"Empty descriptive move: {raw_move!r}")

    upper = cleaned.upper()

    # Castling variants: O-O, 0-0, Castles, Castles(KR), O-O-O, 0-0-0, Castles(QR)
    if upper in ("O-O", "0-0", "CASTLES", "CASTLES(KR)", "CASTLESKR", "CASTLES(K)"):
        for m in board.legal_moves:
            if board.is_kingside_castling(m):
                return m
        raise ValueError(f"Illegal kingside castling {raw_move!r} in {board.fen()}")
    if upper in ("O-O-O", "0-0-0", "CASTLES(QR)", "CASTLESQR", "CASTLES(Q)"):
        for m in board.legal_moves:
            if board.is_queenside_castling(m):
                return m
        raise ValueError(f"Illegal queenside castling {raw_move!r} in {board.fen()}")

    # Fallback: if already valid algebraic SAN (mixed texts), accept cleanly.
    try:
        return board.parse_san(cleaned)
    except ValueError:
        pass

    core, promo = _parse_promotion(cleaned)

    # Capture: <mover>x<target>
    if "x" in core.lower():
        left, right = re.split(r"x", core, maxsplit=1, flags=re.IGNORECASE)
        mover_type, mover_wing, mover_file, mover_disamb = _parse_piece_spec(left)
        if mover_type is None:
            raise ValueError(f"Unrecognized moving piece in capture {raw_move!r}")

        target_sq_list = _target_squares(right, board.turn)
        target_type, target_wing, target_file, target_disamb = (
            (None, None, None, None) if target_sq_list else _parse_piece_spec(right)
        )

        candidates: list[chess.Move] = []
        for m in board.legal_moves:
            if not board.is_capture(m):
                continue
            if promo is not None and m.promotion != promo:
                continue
            if promo is None and m.promotion is not None and m.promotion != chess.QUEEN:
                continue
            if not _matches_from_hint(board, m, mover_type, mover_wing, mover_file, mover_disamb):
                continue
            if target_sq_list:
                if m.to_square not in target_sq_list:
                    continue
            elif target_type is not None:
                captured = board.piece_at(m.to_square)
                if captured is None and board.is_en_passant(m):
                    captured_type = chess.PAWN
                elif captured is not None:
                    captured_type = captured.piece_type
                else:
                    continue
                if captured_type != target_type:
                    continue
                to_file = chess.square_file(m.to_square)
                if target_file:
                    if target_file in EXACT_FILES and to_file not in EXACT_FILES[target_file]:
                        continue
                    if target_file in SHORT_FILES and to_file not in SHORT_FILES[target_file]:
                        continue
                if target_wing == "Q" and to_file > 3:
                    continue
                if target_wing == "K" and to_file < 4:
                    continue
                if target_disamb:
                    dsqs = _target_squares(target_disamb, board.turn)
                    if dsqs and m.to_square not in dsqs:
                        continue
            candidates.append(m)

        if len(candidates) == 1:
            return candidates[0]
        if len(candidates) > 1 and promo is None:
            # Prefer queen promotion if promotion wasn't written explicitly.
            q_promos = [m for m in candidates if m.promotion == chess.QUEEN]
            if len(q_promos) == 1:
                return q_promos[0]
        raise ValueError(
            f"Could not uniquely resolve capture {raw_move!r} "
            f"(matched {len(candidates)} moves) in {board.fen()}"
        )

    # Quiet move: <mover>-<square>
    if "-" in core:
        left, right = core.split("-", 1)
        mover_type, mover_wing, mover_file, mover_disamb = _parse_piece_spec(left)
        if mover_type is None:
            raise ValueError(f"Unrecognized moving piece in {raw_move!r}")
        target_sq_list = _target_squares(right, board.turn)
        if not target_sq_list:
            raise ValueError(f"Unrecognized target square {right!r} in {raw_move!r}")

        candidates = []
        for m in board.legal_moves:
            if m.to_square not in target_sq_list:
                continue
            if promo is not None and m.promotion != promo:
                continue
            if promo is None and m.promotion is not None and m.promotion != chess.QUEEN:
                continue
            if not _matches_from_hint(board, m, mover_type, mover_wing, mover_file, mover_disamb):
                continue
            candidates.append(m)

        if len(candidates) == 1:
            return candidates[0]
        if len(candidates) > 1:
            non_cap = [m for m in candidates if not board.is_capture(m)]
            if len(non_cap) == 1:
                return non_cap[0]
        raise ValueError(
            f"Could not uniquely resolve move {raw_move!r} "
            f"(matched {len(candidates)} moves) in {board.fen()}"
        )

    raise ValueError(f"Unsupported descriptive move format: {raw_move!r}")


def tokenize_descriptive_moves(text: str) -> list[str]:
    """Extract ordered descriptive move tokens from a classic move-list snippet."""
    # Remove brace comments and move numbers like "1.", "12...", "12."
    stripped = re.sub(r"\{[^}]*\}", " ", text)
    stripped = re.sub(r"\b\d+\.(?:\.\.)?", " ", stripped)
    tokens: list[str] = []
    for raw in stripped.split():
        t = raw.strip(".,;:")
        if not t or t in ("1-0", "0-1", "1/2-1/2", "*", "Resigns", "Draws"):
            continue
        if re.match(r"^(?:O-O(?:-O)?|0-0(?:-0)?|Castles(?:\([QK]R?\))?|[QKRNBP][A-Za-z0-9()xX\-=+#!?]*)$", t):
            tokens.append(t)
    return tokens


def convert_descriptive_sequence(
    moves: Iterable[str] | str,
    start_fen: str = chess.STARTING_FEN,
) -> list[ConvertedMove]:
    """Convert a descriptive move sequence or raw move-list string into canonical SAN/UCI + FEN."""
    tokens = tokenize_descriptive_moves(moves) if isinstance(moves, str) else list(moves)
    board = chess.Board(start_fen)
    out: list[ConvertedMove] = []
    for ply, tok in enumerate(tokens):
        fen_before = board.fen()
        move = descriptive_move_to_chess_move(board, tok)
        san = board.san(move)
        uci = move.uci()
        board.push(move)
        out.append(
            ConvertedMove(
                ply=ply,
                descriptive=tok,
                san=san,
                uci=uci,
                fen_before=fen_before,
                fen_after=board.fen(),
            )
        )
    return out
