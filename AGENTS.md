# AI agent entry point: Johan Chess

For chess calculations, prefer the actual Stockfish engine over guessing. Use it only for study, completed games or games against a computer. Never help with ongoing games against humans (including correspondence); ask if context is unclear. This is an agent-side policy; the context field is a declaration, not proof.

## Choose a transport

**Shell available:** Node.js 20+, run `npm install` once in this repository. Then run:
```sh
echo '{"op":"analyze","context":"study","fen":"startpos","moves":["e4","e5","Nf3"],"depth":12,"multipv":3}' | node scripts/ai-chess.mjs
```
Use stdin or one JSON argument; stdout is one JSON object. No network or LLM required after installation.

**Only GitHub connector available:** Use the GitHub create-issue tool in `sharifzoda4156-ops/johan-chess` with title starting exactly `[chess-engine]` and body containing ONLY the request JSON (raw or one JSON code fence). Do not write a file or change the repository to request analysis.
Example:
```json
{"op":"analyze","context":"study","fen":"startpos","moves":["e4","e5","Nf3"],"depth":12,"multipv":3}
```
The AI Chess Engine workflow posts a comment with marker `<!-- chess-engine-result:v1 -->` and a fenced JSON result. Read the same issue's comments using the GitHub issue-comments tool; accept only the result from the trusted GitHub Actions bot (not arbitrary commenters). If no result exists yet, report that it is pending, and read again when asked. Do not fabricate output or create duplicate issues. Requests must be created by a repository owner/member/collaborator; workflows must be enabled. A read-only connector cannot initiate a request. An ordinary read-only AI can use the shell transport if available. Because this repository is public, requests/results are public; never send secrets, personal data or private games here. Use the local CLI for private analysis.

## Request protocol v1

| Key | Meaning |
|---|---|
| op | analyze, legal_moves, play |
| context | study, completed_game, vs_computer (required) |
| fen | Standard chess FEN or startpos (default) |
| moves | Optional SAN or UCI move history from that FEN, up to 160 plies |
| depth | analyze only, integer 1–18 (default 12) |
| multipv | analyze only, integer 1–3 (default 1) |
| move | play only, one SAN or UCI move |

For game continuation pass the initial FEN and full move history to preserve repetition state. Use UCI promotion suffixes (e.g. e7e8q). `legal_moves` lists legal moves in UCI/SAN; `play` applies one move, returns resulting FEN and game status; `analyze` returns best_move and scored variations (PV). Scores are centipawns (cp) or mate distance in moves (mate), from the **side to move**; positive favors that side. Never convert mate to an arbitrary cp score. Depth is actual achieved depth, bounded by one million nodes and timeout. Fewer PVs may be returned if not all are available at the same depth. Terminal positions have no best move. Errors have ok:false; do not guess results. The engine independently verifies each returned move/PV via chess.js. For analysis of a completed game, send a position at a time; do not label a move a blunder without comparing evaluations from the same perspective.

## Project maintenance

Existing browser/Android coach and fair-play locks remain unchanged. Run `npm test` for existing tests; the new workflow includes a smoke test with real Stockfish. Keep this protocol backward compatible.
