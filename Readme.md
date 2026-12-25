# Krikbuzz Live

A real-time cricket match commentary, live prediction, moderated fan chat, and grounded AI Q&A platform built with the MERN stack and raw WebSockets (`ws`).

## 1. Project Overview

Krikbuzz Live simulates and broadcasts live ball-by-ball cricket deliveries to connected fans over WebSockets, supports sequence-based replay on reconnect, runs over-by-over prediction contests with automatic scoring and leaderboards, enforces rate-limited and AI-moderated fan chat, and answers match questions grounded strictly in verified MongoDB match facts.

## 2. Features

- **Real-time Ball Broadcast & Replay**: Raw WebSocket endpoint (`/ws`) streaming `type: "ball"` events with monotonically increasing `seq` numbers, duplicate prevention, and ordered replay via `?since=<seq>`.
- **Match Simulator**: Server-side simulator started once at boot (independent of frontend traffic) with an in-process per-match concurrency lock. Automatically creates the `demo` match on startup.
- **Authentication & RBAC**: JWT Bearer authentication with `bcryptjs` password hashing. Public signup always assigns `role: "fan"`. Admin-only endpoints enforced server-side.
- **Over-by-Over Predictions & Leaderboard**: Users predict run buckets (`0-5`, `6-10`, `11+`) before an over starts. Compound unique indexing prevents duplicate predictions; conditional atomic updates prevent duplicate scoring. Scoring: `10` pts exact, `3` pts adjacent, `0` pts otherwise.
- **Rate-Limited, Moderated Fan Chat**: Sliding-window limit of `5` messages per `10` seconds per user (`HTTP 429`). AI moderation via Gemini API with fail-closed fallback blocklist returning `HTTP 422` for abusive messages.
- **Grounded AI Q&A & Async Commentary**: `POST /api/matches/:id/ask` answers exclusively from deterministic MongoDB-computed facts (refusing unsupported questions). Ball commentary is enriched asynchronously via Gemini without blocking ball persistence or broadcasting.

## 3. Tech Stack

- **Frontend**: React, Vite, Tailwind CSS, native browser `WebSocket` API
- **Backend**: Node.js (v22+), Express 5, `ws` (raw WebSockets), Mongoose 9
- **Database**: MongoDB / MongoDB Atlas
- **Auth & Security**: `jsonwebtoken`, `bcryptjs`, `helmet`, `cors`
- **AI**: Google Gemini API (`gemini-3.8-flash` by default)
- **Testing**: `supertest`, `ws`, `mongodb-memory-server`, `autocannon`, Jest

## 4. Architecture Overview

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the full system diagram, data models, replay mechanism, locking strategy, AI grounding, security, and 100,000-fan scaling plan.

## 5. Folder Structure

```text
krikbuzz-live/
├── client/                  # React + Vite frontend (Vercel)
│   ├── .env.example
│   ├── vercel.json
│   └── src/
│       └── hooks/useMatchSocket.js
├── server/                  # Express + ws backend
│   ├── .env.example
│   ├── app.js
│   ├── server.js
│   ├── config/db.js
│   ├── controllers/
│   │   ├── authController.js
│   │   └── matchController.js
│   ├── middleware/
│   │   ├── adminMiddleware.js
│   │   ├── authMiddleware.js
│   │   └── errorMiddleware.js
│   ├── models/
│   │   ├── Ball.js
│   │   ├── Chat.js
│   │   ├── Match.js
│   │   ├── Prediction.js
│   │   └── User.js
│   ├── routes/
│   │   ├── authRoutes.js
│   │   ├── healthRoutes.js
│   │   └── matchRoutes.js
│   ├── services/
│   │   ├── aiService.js
│   │   ├── askMatchService.js
│   │   ├── commentaryServices.js
│   │   ├── moderationService.js
│   │   ├── predictionServices.js
│   │   └── simulator.js
│   ├── sockets/matchSocket.js
│   ├── tests/
│   │   ├── contracts.test.js
│   │   ├── e2e-runner.js
│   │   ├── setup.js
│   │   └── websocket.test.js
│   └── utils/
│       ├── generateToken.js
│       └── scoreCalculator.js
├── .gitignore
├── ARCHITECTURE.md
└── Readme.md
```

## 6. Local Setup

### Prerequisites
- Node.js >= 20
- MongoDB (local or MongoDB Atlas URI)
- Optional: Google Gemini API key

### Backend
```bash
cd server
cp .env.example .env   # Fill in MONGO_URI, JWT_SECRET, and optional GEMINI_API_KEY
npm install
npm run dev
```

### Frontend
```bash
cd client
cp .env.example .env   # Set VITE_API_URL and VITE_WS_URL for your backend
npm install
npm run dev
```

## 7. Environment Variables

### Server (`server/.env.example`)
| Variable | Description | Default / Example |
| --- | --- | --- |
| `PORT` | HTTP/WebSocket server port | `5000` |
| `NODE_ENV` | Runtime mode | `development` / `production` |
| `MONGO_URI` | MongoDB connection string | `mongodb+srv://...` |
| `CLIENT_URL` | Comma-separated allowed CORS origins | `http://localhost:5173` |
| `JWT_SECRET` | Secret for signing JWT tokens (min 32 chars) | Required |
| `JWT_EXPIRES_IN` | JWT expiration window | `7d` |
| `GEMINI_API_KEY` | Google Gemini API key (server-side only) | Optional |
| `GEMINI_MODEL` | Gemini model name | `gemini-3.8-flash` |
| `GEMINI_TIMEOUT_MS` | Gemini request timeout (ms) | `5000` |
| `SIMULATOR_INTERVAL_MS` | Demo simulator ball interval (ms) | `3000` |

### Client (`client/.env.example`)
| Variable | Description | Example |
| --- | --- | --- |
| `VITE_API_URL` | Backend REST API base URL (HTTPS in prod) | `https://<your-backend-host>/api` |
| `VITE_WS_URL` | Backend WebSocket URL (WSS in prod) | `wss://<your-backend-host>/ws` |

## 8. API Endpoint Documentation

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Returns `{ "status": "ok" }` |
| `POST` | `/api/auth/signup` | Public | Register a new `fan` user (`role` input ignored) |
| `POST` | `/api/auth/login` | Public | Authenticate user and receive JWT |
| `GET` | `/api/auth/me` | Bearer | Get current authenticated user |
| `GET` | `/api/auth/admin-check` | Admin | Verify admin role access |
| `GET` | `/api/matches` | Public | List matches with computed scoreboards |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | Fetch balls with `seq > since` in ascending order |
| `POST` | `/api/matches/:id/predictions` | Bearer | Submit prediction `{ innings, over, bucket }` |
| `GET` | `/api/matches/:id/leaderboard` | Public | Get ranked prediction leaderboard |
| `POST` | `/api/matches/:id/chat` | Bearer | Send moderated fan chat message (5/10s limit) |
| `POST` | `/api/matches/:id/ask` | Bearer | Ask a grounded question about the match |
| `POST` | `/api/matches/:id/simulate` | Admin | Trigger a single simulated delivery |

## 9. WebSocket Documentation

- **URL**: `ws://<host>/ws?matchId=<id>&since=<seq>` (use `wss://` in production)
- **Ball message**: `{ "type": "ball", "matchId": "...", "seq": 1, "innings": 1, "over": 0, "ball": 1, "runs": 4, "totalRuns": 4, "isWicket": false, "isLegal": true, "commentary": "..." }`
- **Leaderboard message**: `{ "type": "leaderboard", "matchId": "...", "leaderboard": [...] }`
- **Chat message**: `{ "type": "chat", "matchId": "...", "message": { "id", "matchId", "userId", "username", "text", "createdAt" } }`
- **Replay & Deduplication**: On connect, the server buffers live events while querying MongoDB for `seq > since`, replays missed balls in ascending `seq` order, flushes buffered live events without duplicates, and then switches to live delivery.

## 10. Test Commands & Actual Test Results

### End-to-End Runner (Executed)
```bash
node server/tests/e2e-runner.js
```
**Actual Result**: `11 passed, 0 failed out of 11`
- Health contract (`{ "status": "ok" }`): `PASS` (51ms)
- Auth signup, role escalation block, duplicate `409`, login, Bearer, admin RBAC: `PASS` (724ms)
- Match listing & `?since=<seq>` strict integer validation: `PASS` (50ms)
- Admin-only `/simulate` (`401`/`403`/`201`): `PASS` (311ms)
- Predictions simultaneous duplicates, over lock, no double scoring, leaderboard: `PASS` (300ms)
- Chat `422` abusive rejection & `5/10s` per-user rate limit: `PASS` (269ms)
- AI grounded answer & unsupported refusal: `PASS` (130ms)
- 50 concurrent WebSocket clients × 5 balls: `PASS` (341ms) — `avg=34.8ms`, `p95=103ms`, `max=104ms` (< `1000ms`)
- WebSocket disconnect/reconnect replay with `since=2`: `PASS` (52ms)
- Concurrent simulator lock (`seq` `[1..5]`): `PASS` (23ms)
- `autocannon` load test (`GET /api/health`, 20 connections, 3s): `PASS` — `1026.67 req/s avg`, `18.97ms avg`, `41ms p99`, `0` errors, `0` non-2xx

### Jest Suite
```bash
npm --prefix server test
```
Note: In this environment, Jest's VM context hits `MongooseServerSelectionError: Missing required sub-document 'driver' in the client metadata document` with Mongoose `9.13.6` + `mongodb-memory-server`. Running the same tests directly via `node server/tests/e2e-runner.js` connects and passes all 11 checks.

## 11. Test Login Instructions

No default hardcoded credentials are stored in source code. To test locally:
1. Register a fan account via `POST /api/auth/signup` with `{ "name": "Fan", "email": "fan@example.com", "password": "password123" }`.
2. To create an admin user for testing `/simulate`, insert or update a user document's `role` field to `"admin"` directly in MongoDB.

## 12. AI Usage Log

- **Google Gemini API** (`server/services/aiService.js`):
  - Chat moderation (`server/services/moderationService.js`) with fail-closed fallback blocklist.
  - Asynchronous single-line ball commentary (`server/services/commentaryServices.js`) triggered via `setImmediate` after ball persistence/broadcast.
  - Grounded match Q&A (`server/services/askMatchService.js`) using pre-computed MongoDB facts and deterministic fallback when `GEMINI_API_KEY` is absent.

## 13. Deployment Link

- **Frontend (Vercel)**: _Not yet deployed — deploy `client/` with `VITE_API_URL` and `VITE_WS_URL`._
- **Backend (Node.js + WebSocket host)**: _Not yet deployed — deploy `server/` with `MONGO_URI`, `JWT_SECRET`, `CLIENT_URL`, and optional `GEMINI_API_KEY`._

## 14. Known Limitations

- In-memory chat rate limiter (`chatTimestampsByUser`) is per-process and would need Redis for multi-instance deployments.
- In-process match lock (`matchLocks`) is per-process; horizontal scaling requires a distributed lock or single simulator leader.
- When `GEMINI_API_KEY` is not set, chat moderation fails closed (`503` for non-abusive messages, `422` for blocklisted abuse) and `/ask` uses deterministic fact-based fallback answers.
- Mongoose 9 logs a deprecation warning for `{ new: true }` in `findOneAndUpdate` inside `predictionServices.js`.
