#!/usr/bin/env bash
set -euo pipefail
# External engine, pinned upstream source and checkpoint revision. Never load trusted pickles.
dir="${1:?installation directory required}"
mkdir -p "$dir"
python3.12 -m venv "$dir/venv"
"$dir/venv/bin/python" -m pip install --disable-pip-version-check --index-url https://download.pytorch.org/whl/cpu 'torch==2.8.0'
"$dir/venv/bin/python" -m pip install --disable-pip-version-check 'maia3 @ git+https://github.com/CSSLab/maia3.git@1e13597c42d4858b7cfd7cfdae01e297263364b2'
curl -fL --retry 3 -o "$dir/maia3-5m.pt" 'https://huggingface.co/UofTCSSLab/Maia3-5M/resolve/b6559de2398d7140b985f28fd2c19fb5e47ddabe/maia3-5m.pt'
# Validate that the model can actually load and return legal candidates before enabling.
COACH_MAIA_CHECKPOINT="$dir/maia3-5m.pt" OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 "$dir/venv/bin/python" scripts/coach-maia.py '{"startFen":"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1","moves":["e2e4","e7e5"],"selfElo":1500,"oppoElo":1500}'
