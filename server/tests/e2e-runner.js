const http = require('http');
const assert = require('assert');
const request = require('supertest');
const WebSocket = require('ws');
const autocannon = require('autocannon');
const app = require('../app');
const Match = require('../models/Match');
const Ball = require('../models/Ball');
const User = require('../models/User');
const Prediction = require('../models/Prediction');
const { initMatchWebSocket } = require('../sockets/matchSocket');
const { generateNextBall } = require('../services/simulator');
const { _resetChatRateLimiter } = require('../controllers/matchController');
const { scoreOverPredictions } = require('../services/predictionServices');
const { INSUFFICIENT_DATA_MESSAGE } = require('../services/askMatchService');
const { connectTestDB, clearTestDB, closeTestDB } = require('./setup');

const MATCH_ID = 'e2e-match-1';

const results = [];
const record = async (name, fn) => {
  const start = Date.now();
  try {
    await fn();
    results.push({ name, status: 'PASS', ms: Date.now() - start });
    console.log(`PASS  ${name} (${Date.now() - start}ms)`);
  } catch (err) {
    results.push({ name, status: 'FAIL', ms: Date.now() - start, error: err.message });
    console.error(`FAIL  ${name} (${Date.now() - start}ms): ${err.message}`);
  }
};

const seedMatch = async (overrides = {}) =>
  Match.create({
    _id: MATCH_ID,
    title: 'E2E Test Match: India vs Australia',
    teamA: 'India',
    teamB: 'Australia',
    venue: 'Test Stadium',
    oversLimit: 5,
    status: 'live',
    teamAPlayers: ['R. Sharma', 'V. Kohli', 'S. Yadav', 'R. Pant', 'H. Pandya'],
    teamBPlayers: ['P. Cummins', 'M. Starc', 'J. Hazlewood', 'A. Zampa'],
    ...overrides,
  });

const signupAndGetToken = async (name, email, password = 'password123', extra = {}) => {
  const res = await request(app)
    .post('/api/auth/signup')
    .send({ name, email, password, ...extra });
  return { res, token: res.body.token, user: res.body.user };
};

const createAdminAndGetToken = async () => {
  await User.create({
    name: 'Admin User',
    email: 'admin@krikbuzz.test',
    password: 'password123',
    role: 'admin',
  });
  const loginRes = await request(app)
    .post('/api/auth/login')
    .send({ email: 'admin@krikbuzz.test', password: 'password123' });
  return { token: loginRes.body.token };
};

const waitForOpen = (ws) =>
  new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });

const connectClient = async (port, matchId, since = 0) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${matchId}&since=${since}`);
  const messages = [];
  ws.on('message', (data) => {
    messages.push({ receivedAt: Date.now(), payload: JSON.parse(data.toString()) });
  });
  await waitForOpen(ws);
  return { ws, messages };
};

const waitForBalls = (messages, expectedCount, timeoutMs = 5000) =>
  new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const balls = messages.filter((m) => m.payload.type === 'ball');
      if (balls.length >= expectedCount) {
        clearInterval(timer);
        resolve(balls);
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for ${expectedCount} balls, got ${balls.length}`));
      }
    }, 10);
  });

const run = async () => {
  await connectTestDB();
  const server = http.createServer(app);
  const wss = initMatchWebSocket(server, { heartbeatIntervalMs: 60000 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    // 1. HEALTH
    await record('HEALTH: GET /api/health returns exact { status: "ok" }', async () => {
      const res = await request(app).get('/api/health');
      assert.strictEqual(res.status, 200);
      assert.deepStrictEqual(res.body, { status: 'ok' });
    });

    // 2. AUTH
    await clearTestDB();
    await record('AUTH: signup, role escalation block, duplicate 409, login, bearer & admin check', async () => {
      const { res } = await signupAndGetToken('Fan One', 'fan1@test.com', 'secret123', { role: 'admin' });
      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.body.user.role, 'fan');
      assert.ok(res.body.token);

      const dup = await signupAndGetToken('Fan Two', 'fan1@test.com');
      assert.strictEqual(dup.res.status, 409);

      const badLogin = await request(app).post('/api/auth/login').send({ email: 'fan1@test.com', password: 'wrong' });
      assert.strictEqual(badLogin.status, 401);

      const { token: adminToken } = await createAdminAndGetToken();

      const noAuth = await request(app).get('/api/auth/me');
      assert.strictEqual(noAuth.status, 401);

      const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${res.body.token}`);
      assert.strictEqual(me.status, 200);
      assert.strictEqual(me.body.user.role, 'fan');
      assert.strictEqual(me.headers['cache-control'], 'no-store');

      const fanAdmin = await request(app).get('/api/auth/admin-check').set('Authorization', `Bearer ${res.body.token}`);
      assert.strictEqual(fanAdmin.status, 403);

      const adminOk = await request(app).get('/api/auth/admin-check').set('Authorization', `Bearer ${adminToken}`);
      assert.strictEqual(adminOk.status, 200);
    });

    // 3. MATCH
    await clearTestDB();
    await record('MATCH: GET /api/matches & /api/matches/:id/balls?since=<seq> contract', async () => {
      await seedMatch();
      await Ball.insertMany([
        { matchId: MATCH_ID, seq: 1, innings: 1, over: 0, ball: 1, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 4, totalRuns: 4, commentary: '4' },
        { matchId: MATCH_ID, seq: 2, innings: 1, over: 0, ball: 2, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 1, totalRuns: 1, commentary: '1' },
        { matchId: MATCH_ID, seq: 3, innings: 1, over: 0, ball: 3, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 6, totalRuns: 6, commentary: '6' },
      ]);

      const matchesRes = await request(app).get('/api/matches');
      assert.strictEqual(matchesRes.status, 200);
      assert.strictEqual(matchesRes.body.matches.length, 1);
      assert.ok(matchesRes.body.matches[0].scoreboard);

      const ballsRes = await request(app).get(`/api/matches/${MATCH_ID}/balls?since=1`);
      assert.strictEqual(ballsRes.status, 200);
      assert.deepStrictEqual(ballsRes.body.balls.map((b) => b.seq), [2, 3]);

      const badFloat = await request(app).get(`/api/matches/${MATCH_ID}/balls?since=1.5`);
      assert.strictEqual(badFloat.status, 400);

      const badNeg = await request(app).get(`/api/matches/${MATCH_ID}/balls?since=-1`);
      assert.strictEqual(badNeg.status, 400);
    });

    // 4. ADMIN
    await clearTestDB();
    await record('ADMIN: POST /api/matches/:id/simulate is admin-only', async () => {
      await seedMatch();
      const { token: fanToken } = await signupAndGetToken('Fan', 'fansim@test.com');
      const { token: adminToken } = await createAdminAndGetToken();

      const unauth = await request(app).post(`/api/matches/${MATCH_ID}/simulate`);
      assert.strictEqual(unauth.status, 401);

      const forbidden = await request(app).post(`/api/matches/${MATCH_ID}/simulate`).set('Authorization', `Bearer ${fanToken}`);
      assert.strictEqual(forbidden.status, 403);

      const allowed = await request(app).post(`/api/matches/${MATCH_ID}/simulate`).set('Authorization', `Bearer ${adminToken}`);
      assert.strictEqual(allowed.status, 201);
      assert.strictEqual(allowed.body.ball.seq, 1);
    });

    // 5. PREDICTIONS
    await clearTestDB();
    await record('PREDICTIONS: simultaneous duplicates blocked, over locked, no double scoring, leaderboard', async () => {
      await seedMatch();
      const { token: fan1 } = await signupAndGetToken('Fan One', 'p1@test.com');
      const { token: fan2 } = await signupAndGetToken('Fan Two', 'p2@test.com');

      const simultaneous = await Promise.all([
        request(app).post(`/api/matches/${MATCH_ID}/predictions`).set('Authorization', `Bearer ${fan1}`).send({ innings: 1, over: 0, bucket: '6-10' }),
        request(app).post(`/api/matches/${MATCH_ID}/predictions`).set('Authorization', `Bearer ${fan1}`).send({ innings: 1, over: 0, bucket: '6-10' }),
        request(app).post(`/api/matches/${MATCH_ID}/predictions`).set('Authorization', `Bearer ${fan1}`).send({ innings: 1, over: 0, bucket: '6-10' }),
      ]);
      const statuses = simultaneous.map((r) => r.status).sort();
      if (JSON.stringify(statuses) !== JSON.stringify([201, 409, 409])) {
        console.error('  [DIAG] simultaneous prediction bodies:', simultaneous.map((r) => ({ status: r.status, message: r.body?.message })));
      }
      assert.deepStrictEqual(statuses, [201, 409, 409]);

      const pred2 = await request(app).post(`/api/matches/${MATCH_ID}/predictions`).set('Authorization', `Bearer ${fan2}`).send({ innings: 1, over: 0, bucket: '0-5' });
      assert.strictEqual(pred2.status, 201);

      await Ball.insertMany([
        { matchId: MATCH_ID, seq: 1, innings: 1, over: 0, ball: 1, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 4, totalRuns: 4, isLegal: true, commentary: '4' },
        { matchId: MATCH_ID, seq: 2, innings: 1, over: 0, ball: 2, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 1, totalRuns: 1, isLegal: true, commentary: '1' },
        { matchId: MATCH_ID, seq: 3, innings: 1, over: 0, ball: 3, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 0, totalRuns: 0, isLegal: true, commentary: '0' },
        { matchId: MATCH_ID, seq: 4, innings: 1, over: 0, ball: 4, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 2, totalRuns: 2, isLegal: true, commentary: '2' },
        { matchId: MATCH_ID, seq: 5, innings: 1, over: 0, ball: 5, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 1, totalRuns: 1, isLegal: true, commentary: '1' },
        { matchId: MATCH_ID, seq: 6, innings: 1, over: 0, ball: 6, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 0, totalRuns: 0, isLegal: true, commentary: '0' },
      ]);

      const locked = await request(app).post(`/api/matches/${MATCH_ID}/predictions`).set('Authorization', `Bearer ${fan2}`).send({ innings: 1, over: 0, bucket: '11+' });
      assert.strictEqual(locked.status, 409);

      const [scoreA, scoreB] = await Promise.all([
        scoreOverPredictions(MATCH_ID, 1, 0),
        scoreOverPredictions(MATCH_ID, 1, 0),
      ]);
      assert.strictEqual(scoreA.scoredCount + scoreB.scoredCount, 2);

      const scoreC = await scoreOverPredictions(MATCH_ID, 1, 0);
      assert.strictEqual(scoreC.scoredCount, 0);

      const lb = await request(app).get(`/api/matches/${MATCH_ID}/leaderboard`);
      assert.strictEqual(lb.status, 200);
      assert.strictEqual(lb.body.leaderboard.length, 2);
      assert.strictEqual(lb.body.leaderboard[0].totalPoints, 10);
      assert.strictEqual(lb.body.leaderboard[1].totalPoints, 3);

      const saved = await Prediction.find({ matchId: MATCH_ID }).lean();
      assert.ok(saved.every((p) => p.scored === true));
    });

    // 6. CHAT
    await clearTestDB();
    _resetChatRateLimiter();
    await record('CHAT: 422 on abusive message, 5 msgs/10s rate limit per user', async () => {
      await seedMatch();
      const { token: user1 } = await signupAndGetToken('Fan One', 'chat1@test.com');
      const { token: user2 } = await signupAndGetToken('Fan Two', 'chat2@test.com');

      const abuse = await request(app).post(`/api/matches/${MATCH_ID}/chat`).set('Authorization', `Bearer ${user1}`).send({ text: 'You are an idiot!' });
      assert.strictEqual(abuse.status, 422);

      // Reset limiter after abuse test so we measure exact 5/10s cleanly
      _resetChatRateLimiter();

      process.env.GEMINI_API_KEY = 'fake-test-key';
      const origFetch = globalThis.fetch;
      globalThis.fetch = async () => ({
        ok: true,
        json: async () => ({ candidates: [{ content: { parts: [{ text: '{"allowed": true}' }] } }] }),
      });

      try {
        for (let i = 1; i <= 5; i += 1) {
          const ok = await request(app).post(`/api/matches/${MATCH_ID}/chat`).set('Authorization', `Bearer ${user1}`).send({ text: `Nice shot ${i}` });
          assert.strictEqual(ok.status, 201);
        }
        const limited = await request(app).post(`/api/matches/${MATCH_ID}/chat`).set('Authorization', `Bearer ${user1}`).send({ text: 'Msg 6' });
        assert.strictEqual(limited.status, 429);

        const other = await request(app).post(`/api/matches/${MATCH_ID}/chat`).set('Authorization', `Bearer ${user2}`).send({ text: 'Go India!' });
        assert.strictEqual(other.status, 201);
      } finally {
        globalThis.fetch = origFetch;
        delete process.env.GEMINI_API_KEY;
      }
    });

    // 7. AI
    await clearTestDB();
    await record('AI: grounded answer & unsupported question refusal', async () => {
      await seedMatch();
      const { token } = await signupAndGetToken('Fan', 'ask@test.com');
      await Ball.insertMany([
        { matchId: MATCH_ID, seq: 1, innings: 1, over: 0, ball: 1, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 6, totalRuns: 6, isLegal: true, commentary: 'Six!' },
        { matchId: MATCH_ID, seq: 2, innings: 1, over: 0, ball: 2, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 0, totalRuns: 0, isWicket: true, isLegal: true, commentary: 'Wicket!' },
      ]);

      const top = await request(app).post(`/api/matches/${MATCH_ID}/ask`).set('Authorization', `Bearer ${token}`).send({ question: 'Who is the top scorer?' });
      assert.strictEqual(top.status, 200);
      assert.ok(top.body.answer.includes('R. Sharma'));

      const unsup = await request(app).post(`/api/matches/${MATCH_ID}/ask`).set('Authorization', `Bearer ${token}`).send({ question: 'What is the weather tomorrow?' });
      assert.strictEqual(unsup.status, 200);
      assert.strictEqual(unsup.body.answer, INSUFFICIENT_DATA_MESSAGE);
    });

    // 8. WEBSOCKET 50 CONCURRENT CLIENTS + LATENCY
    await clearTestDB();
    await record('WS PERF: 50 concurrent clients receive 5 balls in order within 1000ms', async () => {
      await seedMatch({ oversLimit: 20 });
      const CLIENT_COUNT = 50;
      const BALL_COUNT = 5;

      const clients = await Promise.all(
        Array.from({ length: CLIENT_COUNT }, () => connectClient(port, MATCH_ID, 0))
      );

      const latencies = [];
      for (let i = 1; i <= BALL_COUNT; i += 1) {
        const sentAt = Date.now();
        const ball = await generateNextBall(MATCH_ID);
        assert.strictEqual(ball.seq, i);

        await Promise.all(
          clients.map(async (c) => {
            const received = await waitForBalls(c.messages, i, 2000);
            const match = received.find((m) => m.payload.seq === i);
            assert.ok(match);
            assert.strictEqual(match.payload.type, 'ball');
            latencies.push(match.receivedAt - sentAt);
          })
        );
      }

      for (const c of clients) {
        const seqs = c.messages.filter((m) => m.payload.type === 'ball').map((m) => m.payload.seq);
        assert.deepStrictEqual(seqs, [1, 2, 3, 4, 5]);
        c.ws.close();
      }

      latencies.sort((a, b) => a - b);
      const avg = latencies.reduce((a, b) => a + b, 0) / latencies.length;
      const p95 = latencies[Math.floor(latencies.length * 0.95)];
      const max = latencies[latencies.length - 1];
      console.log(`  [PERF] 50 WS clients x 5 balls | avg=${avg.toFixed(1)}ms p95=${p95}ms max=${max}ms`);
      assert.ok(max < 1000, `Expected max latency < 1000ms, got ${max}ms`);
    });

    // 9. WEBSOCKET RECONNECT & REPLAY
    await clearTestDB();
    await record('WS REPLAY: disconnect & reconnect with last seq replays exact order', async () => {
      await seedMatch({ oversLimit: 20 });
      await generateNextBall(MATCH_ID);
      await generateNextBall(MATCH_ID);

      const c1 = await connectClient(port, MATCH_ID, 0);
      const initial = await waitForBalls(c1.messages, 2);
      const lastSeq = initial[initial.length - 1].payload.seq;
      assert.strictEqual(lastSeq, 2);
      c1.ws.close();

      await generateNextBall(MATCH_ID);
      await generateNextBall(MATCH_ID);
      await generateNextBall(MATCH_ID);

      const c2 = await connectClient(port, MATCH_ID, lastSeq);
      const replayed = await waitForBalls(c2.messages, 3);
      assert.deepStrictEqual(replayed.map((m) => m.payload.seq), [3, 4, 5]);
      assert.ok(replayed.every((m) => m.payload.type === 'ball'));
      c2.ws.close();
    });

    // 10. SIMULATOR STABILITY
    await clearTestDB();
    await record('SIMULATOR: concurrent generateNextBall calls produce unique sequential seqs', async () => {
      await seedMatch({ oversLimit: 20 });
      const res = await Promise.all([
        generateNextBall(MATCH_ID),
        generateNextBall(MATCH_ID),
        generateNextBall(MATCH_ID),
        generateNextBall(MATCH_ID),
        generateNextBall(MATCH_ID),
      ]);
      assert.deepStrictEqual(res.map((b) => b.seq).sort((a, b) => a - b), [1, 2, 3, 4, 5]);
    });

    // 11. DEMO MATCH RESET & WEBSOCKET RECOVERY
    await clearTestDB();
    await record('DEMO RESET: completed reset, live/upcoming preserved, chat kept, WS recovers', async () => {
      const Chat = require('../models/Chat');
      const { ensureDemoMatch, DEMO_MATCH_ID } = require('../services/simulator');

      const realUser = await User.create({ name: 'Real Fan', email: 'real@test.com', password: 'password123', role: 'fan' });
      await Match.create({
        _id: 'real-match-1',
        title: 'Real Match',
        teamA: 'England',
        teamB: 'NZ',
        oversLimit: 20,
        status: 'completed',
      });
      await Ball.create({
        matchId: 'real-match-1', seq: 1, innings: 1, over: 0, ball: 1, batsman: 'A', bowler: 'B', runs: 4, totalRuns: 4, commentary: '4',
      });

      // Seed completed demo match with ball, prediction, and chat
      const demo = await ensureDemoMatch();
      assert.strictEqual(demo._id, DEMO_MATCH_ID);
      assert.strictEqual(demo.status, 'live');
      await Ball.create({
        matchId: DEMO_MATCH_ID, seq: 1, innings: 1, over: 0, ball: 1, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 6, totalRuns: 6, commentary: '6',
      });
      await Prediction.create({
        userId: realUser._id, matchId: DEMO_MATCH_ID, innings: 1, over: 1, bucket: '6-10',
      });
      await Chat.create({
        matchId: DEMO_MATCH_ID, userId: realUser._id, username: 'Real Fan', text: 'Keep this message!',
      });

      // Live match must NOT be reset on repeated ensureDemoMatch()
      await ensureDemoMatch();
      assert.strictEqual(await Ball.countDocuments({ matchId: DEMO_MATCH_ID }), 1);
      assert.strictEqual(await Prediction.countDocuments({ matchId: DEMO_MATCH_ID }), 1);

      // Upcoming match must NOT be reset
      await Match.updateOne({ _id: DEMO_MATCH_ID }, { $set: { status: 'upcoming' } });
      await ensureDemoMatch();
      assert.strictEqual((await Match.findById(DEMO_MATCH_ID)).status, 'upcoming');
      assert.strictEqual(await Ball.countDocuments({ matchId: DEMO_MATCH_ID }), 1);

      // Connect WS client holding lastSeq=1 before reset
      const wsClient = await connectClient(port, DEMO_MATCH_ID, 0);
      await waitForBalls(wsClient.messages, 1);

      // Mark demo completed -> reset must clean demo balls & predictions, keep chat & real match
      await Match.updateOne({ _id: DEMO_MATCH_ID }, { $set: { status: 'completed' } });
      await Promise.all([ensureDemoMatch(), ensureDemoMatch()]);

      assert.strictEqual((await Match.findById(DEMO_MATCH_ID)).status, 'live');
      assert.strictEqual(await Ball.countDocuments({ matchId: DEMO_MATCH_ID }), 0);
      assert.strictEqual(await Prediction.countDocuments({ matchId: DEMO_MATCH_ID }), 0);
      assert.strictEqual(await Chat.countDocuments({ matchId: DEMO_MATCH_ID }), 1);
      // Real match & user untouched
      assert.strictEqual((await Match.findById('real-match-1')).status, 'completed');
      assert.strictEqual(await Ball.countDocuments({ matchId: 'real-match-1' }), 1);
      assert.strictEqual(await User.countDocuments({ email: 'real@test.com' }), 1);

      // Open WS client should have received reset event and now receive fresh seq=1
      const freshBall = await generateNextBall(DEMO_MATCH_ID);
      assert.strictEqual(freshBall.seq, 1);
      await new Promise((r) => setTimeout(r, 80));
      assert.ok(wsClient.messages.some((m) => m.payload.type === 'reset'));
      assert.ok(wsClient.messages.some((m) => m.payload.type === 'ball' && m.payload.seq === 1));
      wsClient.ws.close();
    });

    // 12. MODERATION RETRY, FALLBACK & ERROR CATEGORIZATION
    await record('MODERATION: primary success, fallback on 503/429, both down, no fallback on 401/404', async () => {
      const { moderateMessage } = require('../services/moderationService');

      const allowJson = async () => ({
        candidates: [{ content: { parts: [{ text: '{"allowed": true}' }] } }],
      });

      // Primary success -> calls primary only
      let calledUrls = [];
      const rPrimary = await moderateMessage('Nice shot!', {
        apiKey: 'fake-key',
        model: 'gemini-3.8-flash',
        fallbackModel: 'gemini-3.5-flash-lite',
        maxRetries: 1,
        fetchFn: async (url) => {
          calledUrls.push(url);
          return { ok: true, status: 200, json: allowJson };
        },
      });
      assert.strictEqual(rPrimary.allowed, true);
      assert.strictEqual(rPrimary.model, 'gemini-3.8-flash');
      assert.strictEqual(calledUrls.length, 1);

      // Fallback success -> primary returns 503, fallback succeeds
      calledUrls = [];
      const rFallback = await moderateMessage('Nice shot!', {
        apiKey: 'fake-key',
        model: 'gemini-3.8-flash',
        fallbackModel: 'gemini-3.5-flash-lite',
        maxRetries: 0,
        maxTotalMs: 5000,
        fetchFn: async (url) => {
          calledUrls.push(url);
          if (url.includes('gemini-3.8-flash')) {
            return { ok: false, status: 503 };
          }
          return { ok: true, status: 200, json: allowJson };
        },
      });
      assert.strictEqual(rFallback.allowed, true);
      assert.strictEqual(rFallback.model, 'gemini-3.5-flash-lite');
      assert.strictEqual(calledUrls.length, 2);

      // Both models unavailable -> fails closed 503
      calledUrls = [];
      const rBothDown = await moderateMessage('Nice shot!', {
        apiKey: 'fake-key',
        model: 'gemini-3.8-flash',
        fallbackModel: 'gemini-3.5-flash-lite',
        maxRetries: 0,
        maxTotalMs: 5000,
        fetchFn: async (url) => {
          calledUrls.push(url);
          return { ok: false, status: 503 };
        },
      });
      assert.strictEqual(rBothDown.allowed, false);
      assert.strictEqual(rBothDown.statusCode, 503);
      assert.strictEqual(calledUrls.length, 2);

      // 401 auth error -> 1 attempt only, NO fallback, fail closed 503
      calledUrls = [];
      const r401 = await moderateMessage('Nice shot!', {
        apiKey: 'fake-key',
        model: 'gemini-3.8-flash',
        fallbackModel: 'gemini-3.5-flash-lite',
        maxRetries: 2,
        fetchFn: async (url) => { calledUrls.push(url); return { ok: false, status: 401 }; },
      });
      assert.strictEqual(calledUrls.length, 1);
      assert.strictEqual(r401.allowed, false);
      assert.strictEqual(r401.statusCode, 503);

      // 404 invalid model -> 1 attempt only, NO fallback, fail closed 503
      calledUrls = [];
      const r404 = await moderateMessage('Nice shot!', {
        apiKey: 'fake-key',
        model: 'gemini-3.8-flash',
        fallbackModel: 'gemini-3.5-flash-lite',
        maxRetries: 2,
        fetchFn: async (url) => { calledUrls.push(url); return { ok: false, status: 404 }; },
      });
      assert.strictEqual(calledUrls.length, 1);
      assert.strictEqual(r404.allowed, false);
      assert.strictEqual(r404.statusCode, 503);

      // Total deadline & fallback reserve: primary hangs until aborted, fallback succeeds within deadline
      calledUrls = [];
      const deadlineStart = Date.now();
      const rDeadline = await moderateMessage('Nice shot!', {
        apiKey: 'fake-key',
        model: 'gemini-3.8-flash',
        fallbackModel: 'gemini-3.5-flash-lite',
        timeoutMs: 400,
        maxTotalMs: 600,
        maxRetries: 2,
        fetchFn: async (url, init) => {
          calledUrls.push(url);
          if (url.includes('gemini-3.8-flash')) {
            return new Promise((_, reject) => {
              init.signal.addEventListener('abort', () => {
                const err = new Error('aborted');
                err.name = 'AbortError';
                reject(err);
              });
            });
          }
          return { ok: true, status: 200, json: allowJson };
        },
      });
      const elapsed = Date.now() - deadlineStart;
      assert.strictEqual(rDeadline.allowed, true);
      assert.strictEqual(rDeadline.model, 'gemini-3.5-flash-lite');
      assert.strictEqual(calledUrls.length, 2);
      assert.ok(elapsed < 600, `Expected elapsed < 600ms, got ${elapsed}ms`);
    });

    // 12. AUTOCANNON LOAD TEST on GET /api/health
    await record('LOAD TEST: autocannon on GET /api/health (20 connections, 3s)', async () => {
      const stats = await autocannon({
        url: `http://127.0.0.1:${port}/api/health`,
        connections: 20,
        duration: 3,
      });
      console.log(
        `  [LOAD] GET /api/health | req/s avg=${stats.requests.average} | latency avg=${stats.latency.average}ms p99=${stats.latency.p99}ms | errors=${stats.errors} | non2xx=${stats.non2xx}`
      );
      assert.strictEqual(stats.errors, 0);
      assert.strictEqual(stats.non2xx, 0);
    });
  } finally {
    await new Promise((resolve) => wss.close(resolve));
    await new Promise((resolve) => server.close(resolve));
    await closeTestDB();
  }

  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log(`\nSummary: ${passed} passed, ${failed} failed out of ${results.length}`);
  process.exit(failed > 0 ? 1 : 0);
};

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
