# AI-тренер через GitHub Actions

Вход через ChatGPT/OpenAI удалён. Тренер одинаково работает в вебе и в Android-приложении.

## Как это устроено
1. Клиент ([public/coach-client.js](../public/coach-client.js)) запускает workflow `Coach runner` через GitHub API (`workflow_dispatch`) с токеном пользователя. Входные данные: `request_id` и `payload_b64` (вопрос, последние сообщения, завершённая партия, профиль, опциональная агрегированная статистика и флаг сжатия памяти).
2. Раннер ([.github/workflows/coach-runner.yml](../.github/workflows/coach-runner.yml), [scripts/coach-runner.mjs](../scripts/coach-runner.mjs)) работает на `ubuntu-24.04-arm`, восстанавливает из `actions/cache` сборку `llama.cpp`, GGUF-модель и (для завершённых партий) опциональный движок Maia-3, считает оценки позиций Stockfish 18 Lite, формирует детерминированные факты позиции (`public/position-features.js`) и запускает ограниченный цикл инструментов модели (до 6 вызовов).
3. Доступные инструменты раннера:
   - по завершённой партии: `game_report`, `stockfish_move`, `position_facts`, опционально `maia_predict` (см. [docs/coach-maia.md](coach-maia.md));
   - справочные и учебные: `opening_search` (Lichess TSV A–E), `puzzle_search` (стартовая база Lichess CC0), `training_stats` (агрегированная локальная статистика при разрешении) и `memory_update` (сжатие долговременной сводки без конкретных ходов).
4. Все явные ссылки на ходы (`[[played:N]]`, `[[pv:N]]`, `[[opening:N]]`, `[[maia:N]]`) и мини-доски (`[[board:N]]`) проверяются серверным верификатором (`lib/coach-answer-verifier.mjs`). Если модель дважды нарушила правила проверки, раннер возвращает безопасный ответ `degraded: true` только с проверенными данными Stockfish и не сохраняет обновление памяти.
5. Ответ сохраняется артефактом `coach-<request_id>` (хранится 1 день) и публикуется аннотацией задачи `coach-answer:<base64>` (браузер читает аннотацию из-за CORS на скачивание артефактов).
6. Название запуска `coach <request_id>` — по нему клиент находит свой запуск.

## Настройка токена
1. GitHub → Settings → Developer settings → Fine-grained personal access tokens.
2. Репозиторий: только `johan-chess`. Права: **Actions: Read and write** (остальное не нужно).
3. В приложении: Профиль → Тренер → вставить токен → «Сохранить токен» → «Разрешить отправку данных в GitHub Actions».
Токен хранится только в `localStorage` устройства. Локальная память привязана к стабильному хэшу числового GitHub ID (через `GET /user` с офлайн-кэшем), поэтому не теряется при плановой замене токена.

## Модель
По умолчанию `unsloth/Qwen3.5-9B-GGUF` (`Q4_K_M`). Свои (дообученные) веса: переменные репозитория `COACH_GGUF_URL` и `COACH_GGUF_NAME`. Смена имени файла сбрасывает кэш.

## Ограничения и приватность
- **Если репозиторий публичный, входные данные запуска и ответ тренера видны всем в логах Actions.** Для личных данных используйте приватный репозиторий.
- Ответ обычно приходит за 1–4 минуты (первый запуск скачивает модель ~5,6 ГБ и кэширует окружение Maia-3).
- Лимиты: контекст до ~60 КБ, партия до 160 полуходов, ответ до 8000 символов, до 6 вызовов инструментов и до 3 мини-досок `[[board:N]]`.
- Тренер недоступен во время онлайн-партии (честная игра).

## Проверка и бенчмарк качества
- `npm test` — юнит- и интеграционные тесты клиента, верификатора, инструментов и раннера с реальным Stockfish.
- `node scripts/coach-eval.mjs --depth 10` — детерминированный экзамен качества на 30 сценариях (`test/coach-eval-suite.json`: поиск зевков, легальность Stockfish PV, факты позиции, верификатор, память и Fair Play). Автоматически запускается в [.github/workflows/coach-eval.yml](../.github/workflows/coach-eval.yml) (включая опциональный живой прогон GGUF на `ubuntu-24.04-arm` через `run_live_model: true`).
- Пайплайн дообучения открытой модели (Gutenberg Public Domain + Lichess Studies + `Unsloth` QLoRA SFT + GRPO + экспорт `GGUF`): [training/README.md](../training/README.md).
- Сквозной запуск: `gh workflow run coach-runner.yml -f request_id=test0001 -f payload_b64=$(echo '{"question":"Привет"}' | base64 -w0)`, ответ — в аннотации задачи.
