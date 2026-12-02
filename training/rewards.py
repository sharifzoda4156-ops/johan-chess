"""Deterministic python-chess GRPO reward functions for Johan Chess Coach fine-tuning.

Implements Phase 3 verification rewards:
  - Legal SAN & board-fact accuracy (+1.0 legal, -2.0 hard penalty for hallucinated moves/facts)
  - Marker & tool-call hygiene (+0.5 for valid [[played:N]]/[[pv:N]]/[[board:N]] without before/after errors)
  - Socratic pedagogy (+0.5 for not spoiling the first move when hint/socratic mode is requested)
"""

from __future__ import annotations

import re
from typing import Any

import chess

SAN_TOKEN_RE = re.compile(
    r"(?<![A-Za-z0-9_])("
    r"O-O-O|O-O|"
    r"[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|"
    r"[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?|"
    r"[a-h][1-8](?:=[QRBN])?[+#]?"
    r")(?![A-Za-z0-9_])"
)

BOARD_MARKER_RE = re.compile(r"\[\[board:(-?\d+)\]\]")
PLAYED_MARKER_RE = re.compile(r"\[\[played:(\d+)\]\]")
PV_MARKER_RE = re.compile(r"\[\[pv:(\d+)\]\]")
BEFORE_AFTER_BUG_RE = re.compile(
    r"после\s+(?:хода\s+)?(?:\d+\.\s*(?:\.\.\.\s*)?)?\[\[played:(\d+)\]\][^.\n]{0,80}(?:лучш\w*|сильн\w*|следовало)[^.\n]{0,40}\[\[pv:\1\]\]",
    flags=re.IGNORECASE,
)

# Russian/English explicit piece-on-square claims: "слон на c4", "конь на f6", "bishop on c4"
PIECE_CLAIM_RE = re.compile(
    r"\b(?P<piece>король|ферзь|ладь[яи]|слон|кон[ья]|пешк[аи]|king|queen|rook|bishop|knight|pawn)\s+"
    r"(?:на|on)\s+(?P<sq>[a-h][1-8])\b",
    flags=re.IGNORECASE,
)

CLAIM_PIECE_TYPE = {
    "король": chess.KING,
    "king": chess.KING,
    "ферзь": chess.QUEEN,
    "queen": chess.QUEEN,
    "ладья": chess.ROOK,
    "ладьи": chess.ROOK,
    "rook": chess.ROOK,
    "слон": chess.BISHOP,
    "bishop": chess.BISHOP,
    "конь": chess.KNIGHT,
    "коня": chess.KNIGHT,
    "knight": chess.KNIGHT,
    "пешка": chess.PAWN,
    "пешки": chess.PAWN,
    "pawn": chess.PAWN,
}


def strip_markers(text: str) -> str:
    return re.sub(r"\[\[(?:played|pv|board):[^\]]+\]\]", " ", text or "")


def extract_raw_san_tokens(text: str) -> list[str]:
    """Return SAN-like move tokens outside grounded [[played:N]]/[[pv:N]] markers."""
    cleaned = strip_markers(text)
    out: list[str] = []
    for m in SAN_TOKEN_RE.finditer(cleaned):
        tok = m.group(1)
        # Skip single-square coordinate references that aren't pawn moves (handled separately by board facts)
        if re.fullmatch(r"[a-h][1-8]", tok):
            # Keep only if preceded by a move number like "2. e4" or "1... e5"
            prefix = cleaned[max(0, m.start() - 8) : m.start()]
            if not re.search(r"\d+\.(?:\.\.)?\s*$", prefix):
                continue
        out.append(tok)
    return out


def reward_legal_san(
    completion: str,
    fen: str,
    allowed_sans: set[str] | None = None,
) -> float:
    """+1.0 if all mentioned SAN moves are legal in `fen` (or in `allowed_sans`); -2.0 on any illegal move."""
    board = chess.Board(fen)
    legal_sans = {board.san(m).rstrip("+#") for m in board.legal_moves}
    valid = legal_sans | ({s.rstrip("+#") for s in allowed_sans} if allowed_sans else set())

    raw_moves = extract_raw_san_tokens(completion)
    if not raw_moves:
        # Grounded markers with no raw SAN hallucination earn full legal credit if markers exist.
        if PLAYED_MARKER_RE.search(completion) or PV_MARKER_RE.search(completion):
            return 1.0
        return 0.25

    illegal = [m for m in raw_moves if m.rstrip("+#") not in valid]
    if illegal:
        return -2.0
    return 1.0


def reward_board_facts(completion: str, fen: str) -> float:
    """Verify explicit '<piece> на <square>' claims against the actual `chess.Board(fen)`."""
    board = chess.Board(fen)
    claims = list(PIECE_CLAIM_RE.finditer(completion or ""))
    if not claims:
        return 0.0
    for m in claims:
        expected_type = CLAIM_PIECE_TYPE.get(m.group("piece").lower())
        sq = chess.parse_square(m.group("sq").lower())
        piece = board.piece_at(sq)
        if piece is None or piece.piece_type != expected_type:
            return -2.0
    return 0.5


def reward_markers_and_tools(completion: str, total_plies: int) -> float:
    """+0.5 for valid marker indices, <= 3 boards, and no before/after contradiction; -1.5 on violations."""
    text = completion or ""
    if BEFORE_AFTER_BUG_RE.search(text):
        return -1.5

    boards = [int(x) for x in BOARD_MARKER_RE.findall(text)]
    if len(boards) > 3:
        return -1.0
    for idx in boards:
        if idx < 0 or idx >= total_plies:
            return -1.5

    for idx_str in PLAYED_MARKER_RE.findall(text) + PV_MARKER_RE.findall(text):
        idx = int(idx_str)
        if idx < 0 or idx >= total_plies:
            return -1.5

    if boards or PLAYED_MARKER_RE.search(text) or PV_MARKER_RE.search(text):
        return 0.5
    return 0.0


def reward_pedagogy_no_spoiler(
    completion: str,
    best_san: str,
    socratic_mode: bool = False,
) -> float:
    """In Socratic hint mode, reward guiding questions without spoiling `best_san`."""
    if not socratic_mode:
        return 0.0
    text = completion or ""
    clean_best = best_san.rstrip("+#")
    if clean_best and re.search(rf"(?<![A-Za-z0-9]){re.escape(clean_best)}(?![A-Za-z0-9])", text):
        return -1.0
    if "?" in text:
        return 0.5
    return 0.1


def combined_reward(completion: str, meta: dict[str, Any]) -> float:
    """Combined GRPO scalar reward for a single completion + position metadata dict."""
    fen = meta["fen"]
    total_plies = int(meta.get("total_plies", 1))
    allowed_sans = set(meta.get("allowed_sans", []))
    best_san = str(meta.get("best_san", ""))
    socratic = bool(meta.get("socratic_mode", False))

    r_san = reward_legal_san(completion, fen, allowed_sans=allowed_sans)
    r_facts = reward_board_facts(completion, fen)
    r_markers = reward_markers_and_tools(completion, total_plies=total_plies)
    r_pedagogy = reward_pedagogy_no_spoiler(completion, best_san=best_san, socratic_mode=socratic)
    return round(r_san + r_facts + r_markers + r_pedagogy, 4)
