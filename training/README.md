# Johan Chess — Пайплайн дообучения открытого ИИ-тренера (`training/`)

Воспроизводимый пайплайн подготовки открытых данных и дообучения **Qwen3.5-9B / Qwen3.5-4B (Apache 2.0)** под протокол Johan Chess (`[[played:N]]`, `[[pv:N]]`, `[[board:N]]`, `memory_update`, детерминированные факты позиции + сократическая педагогика).

## 1. Структура

| Файл | Назначение |
| :--- | :--- |
| `descriptive_to_san.py` | Конвертер классической описательной нотации (`1. P-K4 P-K4 2. Kt-KB3 QKt-B3`) в канонические `SAN` / `UCI` + `FEN` на каждый полуход (`python-chess`). |
| `ingest_books.py` | Скачивание и разбор классических учебников в общественном достоянии (Gutenberg #33870 Капабланка, #5614 и #4902 Эд. Ласкер) в JSONL. |
| `ingest_lichess_studies.py` | Загрузка публичных учебных студий Lichess с комментариями `{...}`, маркерами `[%csl]` и стрелками `[%cal]`. |
| `annotate_features.py` | Детерминированный экстрактор фактов позиции (`python-chess`: висящие фигуры, связки, изолированные/сдвоенные/проходные пешки, открытые вертикали) + опциональная оценка `Stockfish` + сборка диалогов ChatML. |
| `rewards.py` | Детерминированные GRPO-награды на `python-chess` (легальность ходов `+1.0 / -2.0`, истинность фактов доски, валидность маркеров без противоречия «после/вместо», сократический режим без спойлеров). |
| `train_unsloth_sft.py` | Фаза 2: QLoRA/RsLoRA SFT (`r=64, alpha=128`) через `Unsloth` на бесплатных GPU **Kaggle 2×T4** / Colab / RunPod. |
| `train_grpo_chess.py` | Фаза 3: GRPO поверх SFT с детерминированной проверкой кодом (`rewards.py`) и экспортом `GGUF Q4_K_M` + `SHA256SUMS.json`. |
| `test_training.py` | Офлайн-автотесты парсера, экстрактора признаков и GRPO-наград (`python3 -m unittest discover -s training -v`). |

## 2. Быстрый старт (подготовка данных локально)

```bash
pip install -r training/requirements.txt

# 1) Классические учебники (Public Domain)
python3 training/ingest_books.py --out training/data/books.jsonl

# 2) Открытые студии Lichess
python3 training/ingest_lichess_studies.py --study-id <STUDY_ID> --out training/data/lichess_studies.jsonl

# 3) Аннотация фактами позиции и (опционально) Stockfish
python3 training/annotate_features.py \
  --input training/data/lichess_studies.jsonl \
  --out training/data/annotated_sft.jsonl \
  --stockfish /usr/games/stockfish --depth 14
```

## 3. Дообучение на бесплатном Kaggle GPU (`2×T4`, 30 ч/нед)

```bash
pip install -r training/requirements.txt
pip install "unsloth[colab-new] @ git+https://github.com/unslothai/unsloth.git" trl datasets accelerate peft bitsandbytes

# Фаза 2: SFT (QLoRA r=64)
python3 training/train_unsloth_sft.py \
  --dataset training/data/annotated_sft.jsonl \
  --model Qwen/Qwen3.5-9B \
  --out outputs/johan-coach-sft

# Фаза 3: GRPO (прививка от галлюцинаций) + экспорт в GGUF Q4_K_M
python3 training/train_grpo_chess.py \
  --dataset training/data/annotated_sft.jsonl \
  --model outputs/johan-coach-sft/lora \
  --out outputs/johan-coach-grpo \
  --export-gguf q4_k_m
```

## 4. Публикация весов в GitHub Releases и подключение к `coach-runner.yml`

1. Загрузи полученный `*.Q4_K_M.gguf` и `SHA256SUMS.json` в **GitHub Release** этого репозитория (например, тег `coach-v0.1`).
2. В настройках репозитория (*Settings → Secrets and variables → Actions → Variables*) задай:
   - `COACH_GGUF_URL` = прямая ссылка на `.gguf` из Release
   - `COACH_GGUF_NAME` = имя файла (например `johan-coach-qwen3.5-9b-v0.1.Q4_K_M.gguf`)
3. Запусти workflow **`Coach eval`** (`.github/workflows/coach-eval.yml`) с параметром `run_live_model: true`, чтобы автоматически прогнать экзамен качества на `ubuntu-24.04-arm` перед переключением.
