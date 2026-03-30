# IPL Live Backend

NestJS backend for IPL live score ingestion, change detection, Redis-backed caching, and websocket fanout.

This repository currently contains the backend only. There is no Next.js frontend in this workspace yet.

## What It Does

- Polls live matches on a cron schedule
- Discovers live match IDs from ESPN Cricinfo
- Fetches live score data through a hybrid ingestion flow
- Uses a primary API first, then a fallback scraper
- Caches normalized payloads in Redis
- Emits score update events only when the score changes
- Broadcasts live updates over Socket.IO
- Falls back to in-memory cache if Redis is unavailable

## Current Runtime Flow

```text
Cron
  -> IngestionOrchestratorService
    -> PrimaryApiProvider
    -> Redis cached payload fallback
  -> LiveScoreService
    -> EventBusService
      -> WsListener -> WsGateway -> score_update
      -> NotificationListener
```

## Architecture

The project is organized around the following pieces:

- `EventBus`: internal app-level event propagation
- `RedisService`: short-lived cache with in-memory fallback
- `Ingestion`: live match discovery and score collection
- `LiveScoreService`: change detection and event emission
- `REST controllers`: read-only APIs for matches, score, scorecard, and points table
- `WebsocketModule`: Socket.IO broadcasting
- `NotificationsModule`: listener stub for event-based notifications
- `Mongoose modules`: schemas for matches, live score, scorecard, and points table

## Modules

- [`src/modules/ingestion`](/Users/shubhamjoshi/ipl-live-app/src/modules/ingestion)
  Handles cron polling, provider orchestration, API ingestion, scraper fallback, freshness validation, and cached payload fallback.

- [`src/modules/live-score`](/Users/shubhamjoshi/ipl-live-app/src/modules/live-score)
  Compares incoming score payloads against cached score state, emits `score.updated` only when the score has changed, and exposes the Redis-first live score REST endpoint.

- [`src/modules/websocket`](/Users/shubhamjoshi/ipl-live-app/src/modules/websocket)
  Listens for score update events and broadcasts them over Socket.IO using `score_update`.

- [`src/modules/notifications`](/Users/shubhamjoshi/ipl-live-app/src/modules/notifications)
  Event listener placeholder. Right now it only logs a notification action when the last event type is `WICKET`.

- [`src/modules/matches`](/Users/shubhamjoshi/ipl-live-app/src/modules/matches)
  Exposes read-only match listing and match detail APIs backed by MongoDB, including optional status filtering and live-first sorting.

- [`src/modules/scorecard`](/Users/shubhamjoshi/ipl-live-app/src/modules/scorecard)
  Exposes a read-only scorecard API backed by MongoDB.

- [`src/modules/points-table`](/Users/shubhamjoshi/ipl-live-app/src/modules/points-table)
  Exposes a read-only points table API backed by the `points_table` Mongo collection.

## Ingestion Providers

### Primary API

[`src/modules/ingestion/services/primary-api.provider.ts`](/Users/shubhamjoshi/ipl-live-app/src/modules/ingestion/services/primary-api.provider.ts)

- Uses `axios`
- Timeout: `3000ms`
- Endpoint family: `/currentMatches` and `/liveScore`
- API key from `CRICKETDATA_API_KEY` or `API_KEY`
- Normalizes response into the internal score shape
- Logs structured provider success and failure events

## Change Detection

[`src/modules/live-score/live-score.service.ts`](/Users/shubhamjoshi/ipl-live-app/src/modules/live-score/live-score.service.ts)

- Stores the latest live score snapshot in Redis for 30 seconds
- Compares the previous score JSON with the new score JSON
- Emits `score.updated` only when the score actually changes
- Exposes `getLiveScore(matchId)` for the REST layer using Redis first, then MongoDB fallback

This keeps websocket traffic low and avoids noisy downstream listeners.

## Realtime

Socket.IO is exposed through the Nest websocket gateway.

- Event name: `score_update`
- Payload: normalized live match payload

Relevant files:

- [`src/modules/websocket/ws.gateway.ts`](/Users/shubhamjoshi/ipl-live-app/src/modules/websocket/ws.gateway.ts)
- [`src/modules/websocket/ws.listener.ts`](/Users/shubhamjoshi/ipl-live-app/src/modules/websocket/ws.listener.ts)

## Redis Behavior

[`src/common/redis/redis.service.ts`](/Users/shubhamjoshi/ipl-live-app/src/common/redis/redis.service.ts)

- Uses `ioredis`
- Connects lazily
- Disables offline queueing and reconnect retries
- Falls back to an in-memory `Map` if Redis is unavailable

Current Redis keys:

- `live-score:<matchId>`
- `ingestion-payload:<matchId>`

## API Surface

### Health Check

`GET /`

Response:

```json
{
  "service": "ipl-live-score-backend",
  "status": "ok"
}
```

### Read-Only REST APIs

All successful REST responses use the shared `ApiResponse<T>` shape:

```json
{
  "status": "success",
  "data": {},
  "timestamp": "2026-03-29T12:00:00.000Z"
}
```

Endpoints:

- `GET /matches`
- `GET /matches?status=LIVE`
- `GET /matches/:id`
- `GET /matches/:id/score`
- `GET /matches/:id/scorecard`
- `GET /points-table`

Behavior:

- `/matches` sorts `LIVE` first, `SCHEDULED` or `UPCOMING` second, and `COMPLETED` last
- `/matches/:id` returns `404` if the `matchId` is not found
- `/matches/:id/score` checks Redis key `live-score:<matchId>` first, then falls back to MongoDB
- `/matches/:id/scorecard` returns `[]` when no scorecard exists
- `/points-table` returns `[]` when the collection is empty

Relevant files:

- [`src/modules/matches/matches.controller.ts`](/Users/shubhamjoshi/ipl-live-app/src/modules/matches/matches.controller.ts)
- [`src/modules/live-score/live-score.controller.ts`](/Users/shubhamjoshi/ipl-live-app/src/modules/live-score/live-score.controller.ts)
- [`src/modules/scorecard/scorecard.controller.ts`](/Users/shubhamjoshi/ipl-live-app/src/modules/scorecard/scorecard.controller.ts)
- [`src/modules/points-table/points-table.controller.ts`](/Users/shubhamjoshi/ipl-live-app/src/modules/points-table/points-table.controller.ts)
- [`src/common/utils/api-response.ts`](/Users/shubhamjoshi/ipl-live-app/src/common/utils/api-response.ts)

## Environment Variables

Supported environment variables:

```bash
PORT=3000
HOST=127.0.0.1
MONGODB_URI=mongodb://127.0.0.1:27017/ipl-live
REDIS_URL=redis://127.0.0.1:6379
CRICKETDATA_API_KEY=your_key_here
```

Notes:

- `CRICKETDATA_API_KEY` is required for the primary provider
- `API_KEY` is also accepted as a fallback name for the CricketData key
- `.env` loading is enabled at startup through `dotenv/config`
- If Redis is down, the app will continue with in-memory fallback storage

## Install and Run

Install dependencies:

```bash
npm install
```

Run in development:

```bash
npm run start:dev
```

Build:

```bash
npm run build
```

Run production build:

```bash
npm run start:prod
```

## Test Commands

```bash
npm run test
npm run test:e2e
npm run test:cov
```

## Project Structure

```text
src/
  common/
    constants/
    eventbus/
    redis/
  database/
    schemas/
  modules/
    ingestion/
    live-score/
    matches/
    notifications/
    points-table/
    scorecard/
    websocket/
```

## Current Status

Implemented today:

- NestJS backend bootstrap
- Mongo and Redis wiring
- EventBus-based internal architecture
- Cron-based live polling
- Hybrid ingestion: primary API + scraper fallback
- Freshness validation
- Redis payload fallback in orchestrator
- Score change detection
- Socket.IO broadcast on score updates
- Read-only REST APIs for matches, live score, scorecard, and points table
- Shared API response wrapper for successful JSON responses

Not implemented yet:

- Frontend or PWA app
- Persistent notification delivery
- Production rate limiting and auth
- Rich scorecard/stat ingestion beyond the normalized live score payload

## Notes

- The scraper is intentionally guarded with selector fallback, a timeout, discovery caching, and a basic circuit breaker to keep usage light.
- Some metadata in normalized match payloads is still best-effort because the current ingestion flow prioritizes live score transport over deep match metadata completeness.
