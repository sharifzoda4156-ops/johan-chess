"""Independent UCI client for the official Maia-3 engine. No imported Maia model code."""
import json
import os
import sys
import chess
import chess.engine

def main():
    data = json.loads(sys.argv[1])
    board = chess.Board(data["startFen"])
    for move in data["moves"]:
        board.push_uci(move)
    checkpoint = os.environ["COACH_MAIA_CHECKPOINT"]
    cmd = [sys.executable, "-m", "maia3.uci", "--model", "maia3-5m",
           "--checkpoint-path", checkpoint, "--device", "cpu", "--no-use-amp",
           "--use-uci-history"]
    with chess.engine.SimpleEngine.popen_uci(cmd, timeout=30) as engine:
        engine.configure({"SelfElo": data["selfElo"], "OppoElo": data["oppoElo"], "Temperature": "0", "TopP": "1"})
        infos = engine.analyse(board, chess.engine.Limit(nodes=1), multipv=min(3, board.legal_moves.count()))
        moves = []
        for item in sorted(infos, key=lambda i: i.get("multipv", 1)):
            pv = item.get("pv", [])
            if not pv or pv[0] not in board.legal_moves:
                raise ValueError("Invalid Maia UCI move")
            moves.append(pv[0].uci())
        print(json.dumps({"moves": moves}))
        engine.quit()

if __name__ == "__main__":
    main()
