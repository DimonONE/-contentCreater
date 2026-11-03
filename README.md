# Content Move — генератор нарезок и автопостинг

MVP-система для одного оператора: находит популярные видео, предлагает из них короткие
вертикальные клипы (9:16), переводит и озвучивает через ElevenLabs и публикует по расписанию в
**YouTube Shorts** и **TikTok**. Каждый этап виден в веб-панели в реальном времени.

Полное ТЗ — в [`docs/TZ.md`](docs/TZ.md).

## Архитектура

```
apps/
  api/          NestJS (Fastify): REST /api/v1, WebSocket /events, OAuth-колбэки
  web/          React + Vite: панель (дашборд, канбан, источники, клипы, календарь, …)
  scheduler/    лидер: cron поиска, диспетчер публикаций, автоплан слотов, outbox-релей, очистка
  workers/      все воркеры в одном пакете, тип — через WORKER_TYPE
packages/
  shared/       enum статусов, zod-схемы, события, настройки, скоринг, стейт-машины
  db/           Prisma schema (11 таблиц), transition(), шифрование токенов, seed
  queue/        топология RabbitMQ, consumer с ретраями/DLX, Redis (локи/квоты/pub-sub), кэш настроек
  media/        обёртки ffmpeg/ffprobe, ASS-субтитры, детекция сцен, S3-хранилище
  providers/    youtube, tiktok, elevenlabs, llm, stt, discovery (+ mock-реализации)
infra/          docker-compose (dev/prod), Dockerfile, nginx, Caddy, rabbitmq/definitions.json
```

Хранилища: **PostgreSQL** (источник истины по статусам), **RabbitMQ** (очереди задач, ретраи, DLX),
**Redis** (локи, квоты, rate limit, идемпотентность, pub/sub событий, кэш), **S3/MinIO** (медиа).

6 типов воркеров: `discovery`, `download`, `analyze`, `render` (clip.cut + clip.render),
`dub` (clip.dub + clip.dub.poll), `publish` (publish.youtube/tiktok/poll + stats.collect).

## Пайплайн

```
source:  DISCOVERED → APPROVED → DOWNLOADING → DOWNLOADED → TRANSCRIBING → ANALYZING → CLIPS_PROPOSED
clip:    PROPOSED → APPROVED → CUTTING → DUBBING → RENDERING → READY
variant: PENDING → DUBBING → RENDERING → READY            (ru + en на каждый клип)
publication: DRAFT → SCHEDULED → QUEUED → UPLOADING → PROCESSING → PUBLISHED
```

Переходы — только через `transition(entity, from, to)` с оптимистичной блокировкой
`UPDATE … WHERE status = :from`; каждый переход уходит событием в панель.

## Защита прав (ключевое)

У каждого источника `rights_status`. Загрузка и публикация **блокируются всегда, без переключателя**,
пока статус `UNKNOWN` или `REJECTED`. Фильтр Creative Commons и свои загрузки получают статус
автоматически. Снять блокировку — только проставив права у источника (поштучно или пачкой).

## Быстрый старт (dev, с mock-провайдерами)

Требования: Docker + Docker Compose. Всё внешнее (YouTube/TikTok/ElevenLabs/LLM/STT/S3) замокано
при `MOCK_PROVIDERS=true` — полный прогон без ключей и трат.

```bash
cp .env.example .env
# при желании задайте свой ENCRYPTION_KEY (64 hex) и JWT_SECRET

docker compose -f infra/docker-compose.yml up -d --build
# migrate-сервис применит схему (prisma db push) и прогонит seed
```

- Панель: http://localhost:5173 (логин из `.env`: `operator@example.com` / `change-me`)
- API: http://localhost:4000 (REST `/api/v1`, health `/health`)
- RabbitMQ UI: http://localhost:15672 (contentmove / contentmove)
- MinIO консоль: http://localhost:9001 (minioadmin / minioadmin)

Откройте **Правила поиска** → «Запустить», затем **Источники** → одобрить (и права), далее
наблюдайте пайплайн в **Пайплайн** и публикации в **Календаре**.

## Локальная разработка (без Docker для приложений)

```bash
pnpm install
pnpm --filter @content-move/db generate
# поднять только хранилища:
docker compose -f infra/docker-compose.yml up -d postgres redis rabbitmq minio minio-setup
pnpm --filter @content-move/db push      # схема
pnpm --filter @content-move/db seed      # оператор, аккаунты, демо-правило
pnpm dev                                 # api + web + scheduler + workers (turbo)
```

Для первой настоящей миграции: `pnpm --filter @content-move/db migrate:dev --name init`.

## Тесты

```bash
pnpm test:unit        # юнит: скоринг, стейт-машины, planSlots (вкл. DST), субтитры, mock-провайдеры
MOCK_PROVIDERS=true pnpm e2e   # полный прогон discovery → PUBLISHED (нужны postgres/redis/rabbitmq)
```

CI (`.github/workflows/ci.yml`): lint → typecheck → unit → build → e2e (services) → docker build.

## Переменные окружения

См. [`.env.example`](.env.example). Ключевые: `DATABASE_URL`, `REDIS_URL`, `RABBITMQ_URL`, `S3_*`,
`ENCRYPTION_KEY` (AES-256-GCM для токенов), `JWT_SECRET`, `MOCK_PROVIDERS`, `WORKER_TYPE`,
а также ключи провайдеров (`YOUTUBE_*`, `TIKTOK_*`, `ELEVENLABS_API_KEY`, `LLM_*`, `STT_*`).

## Прод

`docker compose -f infra/docker-compose.prod.yml up -d` — без MinIO (внешний R2/S3), TLS через Caddy,
`MOCK_PROVIDERS=false`, миграции отдельным шагом (`migrate` сервис) до рестарта сервисов.

## Критерии приёмки (ТЗ 12) — где реализовано

| Критерий | Где |
|---|---|
| Поиск с min_views, score, учёт квоты | `handlers/discovery.ts`, `packages/shared/scoring.ts`, Redis `quota:youtube:*` |
| Источник UNKNOWN нельзя скачать/опубликовать | `rightsConfirmed()` в `download.ts` и `publish.ts` |
| ≥3 клипа 10–15 с, границы не режут слова | `handlers/analyze.ts` (`snapToWords ±500мс`) |
| ru/en варианты, субтитры ±200мс, кэш озвучки | `handlers/cut.ts`, `dub.ts` (boundsHash) |
| Файл 1080×1920 H.264, публикация | `packages/media/ffmpeg.ts`, `publish-*.ts` |
| Пост стартует ≤1 мин, перенос/отмена до QUEUED | `scheduler/main.ts`, `publications.controller.ts` |
| Автопланировщик (юнит-тесты, DST) | `scheduler/plan-slots.ts` + `plan-slots.test.ts` |
| Убийство воркера → повтор, без дублей | Redis-локи, outbox, `acquirePublishGuard` |
| Статус в панели ≤2 с | Redis pub/sub → Socket.IO → TanStack Query invalidation |
| FAILED с кодом/логом, Retry с последнего шага | таблица `jobs`, `sources/:id/retry` |
| MOCK_PROVIDERS=true: полный прогон в CI | `scripts/e2e.ts` + CI |
