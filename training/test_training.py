"""Offline unit tests for training/ descriptive converter, study parser, feature extractor, and GRPO rewards."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

import chess

TRAINING_DIR = Path(__file__).resolve().parent
if str(TRAINING_DIR) not in sys.path:
    sys.path.insert(0, str(TRAINING_DIR))

from annotate_features import build_training_example, extract_position_features
from descriptive_to_san import convert_descriptive_sequence, descriptive_move_to_chess_move
from ingest_books import extract_book_segments
from ingest_lichess_studies import parse_comment_metadata, parse_study_pgn
from rewards import (
    combined_reward,
    reward_board_facts,
    reward_legal_san,
    reward_markers_and_tools,
    reward_pedagogy_no_spoiler,
)
from train_grpo_chess import grpo_chess_reward_fn


class DescriptiveNotationTests(unittest.TestCase):
    def test_italian_game_and_castling(self) -> None:
        line = "1. P-K4 P-K4 2. Kt-KB3 QKt-B3 3. B-B4 B-B4 4. O-O Kt-B3 5. P-Q3 P-Q3"
        converted = convert_descriptive_sequence(line)
        self.assertEqual(
            [m.san for m in converted],
            ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "O-O", "Nf6", "d3", "d6"],
        )
        self.assertEqual(converted[0].uci, "e2e4")
        self.assertEqual(converted[6].uci, "e1g1")
        self.assertEqual(converted[-1].fen_after.split(" ")[1], "w")

    def test_captures_checks_and_queenside_castling(self) -> None:
        line = "1. P-K4 P-Q4 2. PxP QxP 3. Kt-QB3 Q-QR4 4. P-Q4 Kt-KB3 5. B-Q2 B-Kt5 6. B-K2 BxB 7. QxB QKt-B3 8. O-O-O"
        converted = convert_descriptive_sequence(line)
        self.assertEqual(
            [m.san for m in converted],
            ["e4", "d5", "exd5", "Qxd5", "Nc3", "Qa5", "d4", "Nf6", "Bd2", "Bg4", "Be2", "Bxe2", "Qxe2", "Nc6", "O-O-O"],
        )

    def test_promotion_in_descriptive_notation(self) -> None:
        board = chess.Board("8/4P3/8/8/8/8/6k1/4K3 w - - 0 1")
        move = descriptive_move_to_chess_move(board, "P-K8=Q")
        self.assertEqual(move.uci(), "e7e8q")

    def test_book_segment_extraction(self) -> None:
        raw = (
            "CHAPTER I\n\n"
            "1. P-K4 P-K4 2. Kt-KB3 QKt-B3 3. B-Kt5 P-QR3 4. B-R4 Kt-B3\n\n"
            "This is the Ruy Lopez opening where White pressures the knight on c6.\n"
        )
        segs = extract_book_segments(
            raw,
            source_id="test_book",
            title="Chess Fundamentals",
            author="Capablanca",
            license_name="Public Domain",
        )
        self.assertEqual(len(segs), 1)
        self.assertEqual(segs[0]["moves_san"], ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6"])
        self.assertIn("Ruy Lopez", segs[0]["commentary"])


class LichessStudyParserTests(unittest.TestCase):
    def test_extracts_comments_arrows_and_highlights(self) -> None:
        pgn = (
            '[Event "Italian Study: Chapter 1"]\n'
            '[Site "https://lichess.org/study/AbCdEfGh"]\n\n'
            "1. e4 e5 2. Nf3 Nc6 3. Bc4 { [%csl Gf7][%cal Gc4f7] White targets the weak f7 square. } "
            "3... Nf6 { [%eval 0.25] Two Knights Defense. } *\n"
        )
        recs = parse_study_pgn(pgn, study_id="AbCdEfGh")
        self.assertEqual(len(recs), 2)
        self.assertEqual(recs[0]["san"], "Bc4")
        self.assertEqual(recs[0]["highlights"], ["Gf7"])
        self.assertEqual(recs[0]["arrows"], ["Gc4f7"])
        self.assertIn("weak f7", recs[0]["comment"])
        self.assertEqual(recs[1]["eval"], "0.25")

    def test_parse_comment_metadata_strips_commands(self) -> None:
        meta = parse_comment_metadata("[%csl Rf7,Ge5][%cal Gc4f7] Хороший развивающий ход.")
        self.assertEqual(meta["text"], "Хороший развивающий ход.")
        self.assertEqual(meta["highlights"], ["Rf7", "Ge5"])
        self.assertEqual(meta["arrows"], ["Gc4f7"])


class FeatureExtractorAndDialogueTests(unittest.TestCase):
    def test_detects_pin_hanging_and_isolated_pawn(self) -> None:
        # Black knight on c6 is pinned by White bishop on b5 to King on e8; White pawn on d4 is isolated; Black pawn on e5 is hanging
        board = chess.Board("r1bqk1nr/ppp2ppp/2n5/1B2p3/3P4/5N2/PP3PPP/RNBQK2R b KQkq - 0 5")
        feats = extract_position_features(board)
        self.assertIn("N@c6", feats["pins"]["black"])
        self.assertIn("d4", feats["isolated_pawns"]["white"])
        self.assertIn("P@e5", feats["hanging"]["black"])
        self.assertEqual(feats["phase"], "opening")

    def test_builds_chatml_training_example(self) -> None:
        fen = "rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2"
        ex = build_training_example(
            fen=fen,
            played_san="g4",
            best_san="e4",
            ply=2,
            explanation_ru="Ход [[played:2]] ослабляет короля. Лучше было [[pv:2]]. [[board:2]]",
            engine_eval_cp=-10000,
        )
        self.assertEqual(len(ex["messages"]), 3)
        self.assertEqual(ex["meta"]["ply"], 2)
        self.assertIn("Qh4#", [chess.Board(fen).san(m) for m in chess.Board(fen).legal_moves])


class GrpoRewardTests(unittest.TestCase):
    def test_legal_vs_illegal_san_reward(self) -> None:
        fen = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"
        self.assertEqual(reward_legal_san("Сильный ход: 2. Nf3 развивает коня.", fen), 1.0)
        self.assertEqual(reward_legal_san("Попробуй 2. Qxh8 с выигрышем ладьи.", fen), -2.0)

    def test_board_fact_reward_catches_invented_piece(self) -> None:
        fen = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3"
        self.assertEqual(reward_board_facts("Слон на c4 контролирует диагональ.", fen), 0.5)
        self.assertEqual(reward_board_facts("Ферзь на c4 атакует f7.", fen), -2.0)

    def test_marker_and_before_after_contradiction_penalty(self) -> None:
        good = "Вместо [[played:2]] следовало сыграть [[pv:2]]. [[board:2]]"
        bad_contradiction = "После хода [[played:2]] лучше было [[pv:2]]."
        bad_oob = "Смотри диаграмму [[board:99]]."
        self.assertEqual(reward_markers_and_tools(good, total_plies=4), 0.5)
        self.assertLess(reward_markers_and_tools(bad_contradiction, total_plies=4), 0.0)
        self.assertLess(reward_markers_and_tools(bad_oob, total_plies=4), 0.0)

    def test_socratic_no_spoiler_reward(self) -> None:
        self.assertEqual(
            reward_pedagogy_no_spoiler("Посмотри на незащищённую диагональ e1-h4 — какой шах опасен?", "Qh4#", socratic_mode=True),
            0.5,
        )
        self.assertEqual(
            reward_pedagogy_no_spoiler("Сыграй Qh4# и поставь мат.", "Qh4#", socratic_mode=True),
            -1.0,
        )

    def test_combined_and_batch_grpo_callback(self) -> None:
        meta = {
            "fen": "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
            "total_plies": 5,
            "allowed_sans": ["Bc4", "Bc5"],
            "best_san": "Bc5",
            "socratic_mode": False,
        }
        good = "Слон на c4 активен; вместо [[played:4]] лучше [[pv:4]]. [[board:4]]"
        bad = "После хода [[played:4]] лучше было [[pv:4]] и ферзь на c4 бьёт e8."
        scores = grpo_chess_reward_fn([good, bad], [meta, meta])
        self.assertGreater(scores[0], 1.5)
        self.assertLess(scores[1], -1.0)
        self.assertEqual(scores[0], combined_reward(good, meta))


if __name__ == "__main__":
    unittest.main()
