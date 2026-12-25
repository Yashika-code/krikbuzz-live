# Krikbuzz Live — Architecture Documentation

## 1. System Architecture Diagram

```mermaid
flowchart LR
    Client["React + Vite Client (Vercel)\nuseMatchSocket (WSS)"]
    API["Express 5 REST API\n(Auth, Matches, Predictions, Chat, Ask)"]
    WS["Raw WebSocket Server (/ws)\nws + Replay Buffer"]
    Sim["Ball Simulator\n(In-Process Lock + Timer)"]
    DB["MongoDB Atlas\n(Matches, Balls, Users, Predictions, Chats)"]
    AI["Google Gemini API\n(Moderation, Commentary, Q&A)"]

    Client -- "HTTPS REST + Bearer JWT" --> API
    Client <-- "WSS /ws?matchId=...&since=..." --> WS
    API --> DB
    API --> AI
    API --> WS
    Sim --> DB
    Sim --> WS
    Sim -. "Async setImmediate" .-> AI
```

## 2. Frontend Architecture

- **Framework**: React + Vite, deployed as a static SPA on Vercel ([client/vercel.json](./client/vercel.json) rewrites all routes to `index.html`).
- **Environment Config**: Reads `VITE_API_URL` (HTTPS) and `VITE_WS_URL` (WSS) at build time ([client/.env.example](./client/.env.example)).
- **Real-Time Hook** (`client/src/hooks/useMatchSocket.js`):
  - Connects to `/ws?matchId=<id>&since=<lastSeq>`.
  - Tracks seen sequence numbers in a `Set` (`seenSeqsRef`) and `lastSeqRef` to guarantee deduplicated, ordered updates.
  - Reconnects automatically with exponential backoff (`2.5s` up to `15s`) and replays missed deliveries from `lastSeqRef.current`.

## 3. Backend Architecture

- **Server Entry** (`server/server.js`): Creates a shared Node HTTP server for Express (`server/app.js`) and `ws` (`server/sockets/matchSocket.js`). Connects to MongoDB, ensures the `demo` match exists (`ensureDemoMatch`), and starts the simulator once at startup independent of frontend traffic.
- **Database Connection** (`server/config/db.js`): Registers Mongoose listeners for `disconnected`, `reconnected`, and `error` events with `serverSelectionTimeoutMS: 5000` and `socketTimeoutMS: 45000`.
- **Middleware**: `helmet`, `cors` (restricted to `CLIENT_URL` origins), `morgan`, `protect` (Bearer JWT verification), `requireAdmin` (server-side role check), and centralized error handling.

## 4. MongoDB Data Models

| Model | File | Key Fields & Indexes |
| --- | --- | --- |
| `User` | `server/models/User.js` | `name`, `email` (unique), `password` (bcrypt hashed, `select: false`), `role` (`fan` \| `admin`) |
| `Match` | `server/models/Match.js` | `_id` (string), `title`, `teamA`, `teamB`, `oversLimit`, `status`, rosters |
| `Ball` | `server/models/Ball.js` | `matchId`, `seq`, `innings`, `over`, `ball`, `runs`, `extras`, `totalRuns`, `isWicket`, `isLegal`, `commentary`, `aiCommentaryGenerated`. Unique index: `{ matchId: 1, seq: 1 }` |
| `Prediction` | `server/models/Prediction.js` | `userId`, `matchId`, `innings`, `over`, `bucket`, `actualRuns`, `actualBucket`, `points`, `scored`. Unique index: `{ userId: 1, matchId: 1, innings: 1, over: 1 }` |
| `Chat` | `server/models/Chat.js` | `matchId`, `userId`, `username`, `text` (max `500` chars). Index: `{ matchId: 1, createdAt: 1 }` |

## 5. Ball Sequence Generation

- Implemented in `server/services/simulator.js`.
- `withMatchLock(matchId, fn)` serializes ball generation per match in-process.
- Reads existing balls sorted by `seq: 1`, computes `seq = lastSeq + 1`, persists the `Ball` document (enforced by unique `{ matchId, seq }` index), and broadcasts to subscribed WebSocket clients.
- Illegal deliveries (`wide`, `noball`) do not advance the legal ball count or over count.
- When the 6th legal ball of an over is persisted, `scoreOverPredictions` runs and broadcasts updated leaderboard rankings.

## 6. WebSocket Reconnect / Replay Mechanism

- Implemented in `server/sockets/matchSocket.js`.
- On connection with `?matchId=<id>&since=<seq>`:
  1. Validates `matchId` and non-negative integer `since`.
  2. Registers client immediately with `isReplaying: true` and buffers any incoming live `ball` events (up to `500`).
  3. Queries MongoDB for `{ matchId, seq: { $gt: since } }` sorted ascending and sends each via `safeSend`.
  4. Flushes buffered live events sorted by `seq`. `safeSend` skips any event where `payload.seq <= client.lastSentSeq`, guaranteeing no duplicates.
  5. Sets `isReplaying: false` for direct live broadcasting.
- Heartbeat pings every `30s` terminate dead connections.

## 7. Prediction Scoring and Locking

- Implemented in `server/services/predictionServices.js`.
- **Duplicate Prevention**: Unique compound index `{ userId, matchId, innings, over }` returns `HTTP 409` on concurrent or repeated submissions.
- **Over Locking**: Checks `hasOverStarted(matchId, innings, over)` before insert **and** re-checks after insert (rolling back on race condition) to close the TOCTOU window during over transitions.
- **Idempotent Scoring**: Uses `Prediction.findOneAndUpdate({ _id, scored: false }, { $set: ... })` so concurrent scoring calls never double-score.
- **Points**: `10` for exact bucket (`0-5`, `6-10`, `11+`), `3` for adjacent bucket, `0` otherwise.

## 8. AI Architecture and Grounding

- **Centralized Client** (`server/services/aiService.js`): Calls Gemini with `AbortController` timeouts, handles missing keys, `429`, and API errors cleanly without exposing API keys or system prompts.
- **Chat Moderation** (`server/services/moderationService.js`): Classifies messages via Gemini. Fails closed on errors/missing key (`422` for blocklisted abuse, `503` otherwise).
- **Grounded Match Q&A** (`server/services/askMatchService.js`): Deterministically computes verified match facts from MongoDB (never lets the LLM query the DB or compute stats), passes them as JSON to Gemini with a strict grounding system prompt, and falls back to a deterministic fact-based responder when Gemini is unavailable. Unsupported questions return `"The available match data is insufficient to answer that question."`.
- **Async Commentary** (`server/services/commentaryServices.js`): Immediate deterministic commentary is stored and broadcast with the ball. `setImmediate` asynchronously enriches the ball once (`aiCommentaryGenerated` guard) without blocking delivery.

## 9. Security Considerations

- Passwords hashed with `bcryptjs` (`10` salt rounds); excluded from queries by default (`select: false`).
- Public signup forces `role: "fan"`, ignoring any client-supplied role.
- Admin routes (`/api/auth/admin-check`, `/api/matches/:id/simulate`) strictly require `protect` + `requireAdmin`.
- All secrets (`JWT_SECRET`, `MONGO_URI`, `GEMINI_API_KEY`) loaded from environment variables only; `.env` files are git-ignored.
- HTTP headers hardened with `helmet`; CORS restricted to `CLIENT_URL`.

## 10. Scaling Considerations for 100,000 Fans

To scale beyond a single Node.js process:
1. **WebSocket Fan-Out**: Introduce Redis Pub/Sub (or a dedicated WS gateway fleet) so multiple stateless backend instances receive ball events from a single simulator leader and fan out to local connections.
2. **Simulator Leadership**: Run the simulator in a dedicated worker service or use a distributed lock (Redis / MongoDB lease) so only one instance generates deliveries.
3. **Distributed Rate Limiting**: Replace the in-memory `chatTimestampsByUser` `Map` with Redis sorted sets or sliding-window counters.
4. **Read Scaling & Caching**: Cache `GET /api/matches` scoreboards and `GET /api/matches/:id/leaderboard` in Redis (short TTL or event-invalidated) and route replay reads to MongoDB Atlas read replicas.
5. **AI Throughput**: Queue async commentary and batch/rate-limit Gemini calls behind a message queue (SQS/BullMQ) to absorb traffic spikes.
