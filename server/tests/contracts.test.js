const request = require('supertest');
const app = require('../app');
const Match = require('../models/Match');
const Ball = require('../models/Ball');
const User = require('../models/User');
const Prediction = require('../models/Prediction');
const { _resetChatRateLimiter } = require('../controllers/matchController');
const { scoreOverPredictions } = require('../services/predictionServices');
const { INSUFFICIENT_DATA_MESSAGE } = require('../services/askMatchService');
const { connectTestDB, clearTestDB, closeTestDB } = require('./setup');

const MATCH_ID = 'test-match-1';

const seedMatch = async (overrides = {}) => {
  return Match.create({
    _id: MATCH_ID,
    title: 'Test Match: India vs Australia',
    teamA: 'India',
    teamB: 'Australia',
    venue: 'Test Stadium',
    oversLimit: 5,
    status: 'live',
    teamAPlayers: ['R. Sharma', 'V. Kohli', 'S. Yadav', 'R. Pant', 'H. Pandya'],
    teamBPlayers: ['P. Cummins', 'M. Starc', 'J. Hazlewood', 'A. Zampa'],
    ...overrides,
  });
};

const signupAndGetToken = async (name, email, password = 'password123', extra = {}) => {
  const res = await request(app)
    .post('/api/auth/signup')
    .send({ name, email, password, ...extra });
  return { res, token: res.body.token, user: res.body.user };
};

const createAdminAndGetToken = async () => {
  const user = await User.create({
    name: 'Admin User',
    email: 'admin@krikbuzz.test',
    password: 'password123',
    role: 'admin',
  });
  const loginRes = await request(app)
    .post('/api/auth/login')
    .send({ email: 'admin@krikbuzz.test', password: 'password123' });
  return { user, token: loginRes.body.token };
};

beforeAll(async () => {
  await connectTestDB();
}, 60000);

beforeEach(async () => {
  await clearTestDB();
  _resetChatRateLimiter();
});

afterAll(async () => {
  await closeTestDB();
}, 30000);

describe('HEALTH Contract', () => {
  test('GET /api/health returns exact { status: "ok" }', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('AUTH Contract', () => {
  test('POST /api/auth/signup creates fan and ignores client role escalation', async () => {
    const { res } = await signupAndGetToken('Fan One', 'fan1@test.com', 'secret123', {
      role: 'admin',
    });
    expect(res.status).toBe(201);
    expect(res.body.token).toBeDefined();
    expect(res.body.user.role).toBe('fan');
    expect(res.body.user.email).toBe('fan1@test.com');
  });

  test('POST /api/auth/signup rejects duplicate email with 409', async () => {
    await signupAndGetToken('Fan One', 'dup@test.com');
    const { res } = await signupAndGetToken('Fan Two', 'dup@test.com');
    expect(res.status).toBe(409);
  });

  test('POST /api/auth/login authenticates valid user and rejects invalid password', async () => {
    await signupAndGetToken('Fan One', 'login@test.com', 'secret123');

    const ok = await request(app)
      .post('/api/auth/login')
      .send({ email: 'login@test.com', password: 'secret123' });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeDefined();

    const bad = await request(app)
      .post('/api/auth/login')
      .send({ email: 'login@test.com', password: 'wrongpassword' });
    expect(bad.status).toBe(401);
  });

  test('Bearer token authentication and server-side role enforcement', async () => {
    const { token: fanToken } = await signupAndGetToken('Fan', 'fanrole@test.com');
    const { token: adminToken } = await createAdminAndGetToken();

    // Missing token
    const noAuth = await request(app).get('/api/auth/me');
    expect(noAuth.status).toBe(401);

    // Valid fan token on /me
    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(me.status).toBe(200);
    expect(me.body.user.role).toBe('fan');

    // Fan blocked from admin-only route
    const fanAdminCheck = await request(app)
      .get('/api/auth/admin-check')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(fanAdminCheck.status).toBe(403);

    // Admin allowed on admin-only route
    const adminCheck = await request(app)
      .get('/api/auth/admin-check')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminCheck.status).toBe(200);
  });
});

describe('MATCH Contract', () => {
  test('GET /api/matches returns matches with scoreboard', async () => {
    await seedMatch();
    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.matches)).toBe(true);
    expect(res.body.matches).toHaveLength(1);
    expect(res.body.matches[0].scoreboard).toBeDefined();
  });

  test('GET /api/matches/:id/balls?since=<seq> returns ordered balls after seq', async () => {
    await seedMatch();
    await Ball.insertMany([
      {
        matchId: MATCH_ID,
        seq: 1,
        innings: 1,
        over: 0,
        ball: 1,
        batsman: 'R. Sharma',
        bowler: 'P. Cummins',
        runs: 4,
        totalRuns: 4,
        commentary: 'Four!',
      },
      {
        matchId: MATCH_ID,
        seq: 2,
        innings: 1,
        over: 0,
        ball: 2,
        batsman: 'R. Sharma',
        bowler: 'P. Cummins',
        runs: 1,
        totalRuns: 1,
        commentary: 'Single.',
      },
      {
        matchId: MATCH_ID,
        seq: 3,
        innings: 1,
        over: 0,
        ball: 3,
        batsman: 'R. Sharma',
        bowler: 'P. Cummins',
        runs: 6,
        totalRuns: 6,
        commentary: 'Six!',
      },
    ]);

    const res = await request(app).get(`/api/matches/${MATCH_ID}/balls?since=1`);
    expect(res.status).toBe(200);
    expect(res.body.balls.map((b) => b.seq)).toEqual([2, 3]);

    // Reject float or negative since
    const badFloat = await request(app).get(`/api/matches/${MATCH_ID}/balls?since=1.5`);
    expect(badFloat.status).toBe(400);

    const badNeg = await request(app).get(`/api/matches/${MATCH_ID}/balls?since=-1`);
    expect(badNeg.status).toBe(400);
  });
});

describe('ADMIN Contract', () => {
  test('POST /api/matches/:id/simulate is admin-only', async () => {
    await seedMatch();
    const { token: fanToken } = await signupAndGetToken('Fan', 'fansim@test.com');
    const { token: adminToken } = await createAdminAndGetToken();

    const unauth = await request(app).post(`/api/matches/${MATCH_ID}/simulate`);
    expect(unauth.status).toBe(401);

    const forbidden = await request(app)
      .post(`/api/matches/${MATCH_ID}/simulate`)
      .set('Authorization', `Bearer ${fanToken}`);
    expect(forbidden.status).toBe(403);

    const allowed = await request(app)
      .post(`/api/matches/${MATCH_ID}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(allowed.status).toBe(201);
    expect(allowed.body.ball).toBeDefined();
    expect(allowed.body.ball.seq).toBe(1);
  });
});

describe('PREDICTIONS Contract', () => {
  test('Prevents duplicate predictions, simultaneous duplicates, locks started overs, and avoids double scoring', async () => {
    await seedMatch();
    const { token: fan1 } = await signupAndGetToken('Fan One', 'p1@test.com');
    const { token: fan2 } = await signupAndGetToken('Fan Two', 'p2@test.com');

    // Simultaneous submissions by same user for same over -> only 1 succeeds
    const simultaneous = await Promise.all([
      request(app)
        .post(`/api/matches/${MATCH_ID}/predictions`)
        .set('Authorization', `Bearer ${fan1}`)
        .send({ innings: 1, over: 0, bucket: '6-10' }),
      request(app)
        .post(`/api/matches/${MATCH_ID}/predictions`)
        .set('Authorization', `Bearer ${fan1}`)
        .send({ innings: 1, over: 0, bucket: '6-10' }),
      request(app)
        .post(`/api/matches/${MATCH_ID}/predictions`)
        .set('Authorization', `Bearer ${fan1}`)
        .send({ innings: 1, over: 0, bucket: '6-10' }),
    ]);
    const statuses = simultaneous.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409]);

    // Second user predicts adjacent bucket
    const pred2 = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan2}`)
      .send({ innings: 1, over: 0, bucket: '0-5' });
    expect(pred2.status).toBe(201);

    // Complete over 0 with 8 total runs (bucket '6-10')
    await Ball.insertMany([
      { matchId: MATCH_ID, seq: 1, innings: 1, over: 0, ball: 1, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 4, totalRuns: 4, isLegal: true, commentary: '4' },
      { matchId: MATCH_ID, seq: 2, innings: 1, over: 0, ball: 2, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 1, totalRuns: 1, isLegal: true, commentary: '1' },
      { matchId: MATCH_ID, seq: 3, innings: 1, over: 0, ball: 3, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 0, totalRuns: 0, isLegal: true, commentary: '0' },
      { matchId: MATCH_ID, seq: 4, innings: 1, over: 0, ball: 4, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 2, totalRuns: 2, isLegal: true, commentary: '2' },
      { matchId: MATCH_ID, seq: 5, innings: 1, over: 0, ball: 5, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 1, totalRuns: 1, isLegal: true, commentary: '1' },
      { matchId: MATCH_ID, seq: 6, innings: 1, over: 0, ball: 6, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 0, totalRuns: 0, isLegal: true, commentary: '0' },
    ]);

    // Locked over rejects new predictions
    const locked = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan2}`)
      .send({ innings: 1, over: 0, bucket: '11+' });
    expect(locked.status).toBe(409);

    // Run scoring twice concurrently -> scored only once
    const [scoreA, scoreB] = await Promise.all([
      scoreOverPredictions(MATCH_ID, 1, 0),
      scoreOverPredictions(MATCH_ID, 1, 0),
    ]);
    expect(scoreA.scoredCount + scoreB.scoredCount).toBe(2);

    // Running again scores 0
    const scoreC = await scoreOverPredictions(MATCH_ID, 1, 0);
    expect(scoreC.scoredCount).toBe(0);

    // Leaderboard reflects exact (10 pts) and adjacent (3 pts)
    const lb = await request(app).get(`/api/matches/${MATCH_ID}/leaderboard`);
    expect(lb.status).toBe(200);
    expect(lb.body.leaderboard).toHaveLength(2);
    expect(lb.body.leaderboard[0].totalPoints).toBe(10);
    expect(lb.body.leaderboard[1].totalPoints).toBe(3);

    const saved = await Prediction.find({ matchId: MATCH_ID }).lean();
    expect(saved.every((p) => p.scored === true)).toBe(true);
  });
});

describe('CHAT Contract', () => {
  test('Rejects abusive message with HTTP 422', async () => {
    await seedMatch();
    const { token } = await signupAndGetToken('Fan', 'abuse@test.com');

    const res = await request(app)
      .post(`/api/matches/${MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'You are an idiot!' });
    expect(res.status).toBe(422);
  });

  test('Enforces 5 messages per 10 seconds per user independently', async () => {
    await seedMatch();
    const { token: user1 } = await signupAndGetToken('Fan One', 'chat1@test.com');
    const { token: user2 } = await signupAndGetToken('Fan Two', 'chat2@test.com');

    // Mock Gemini moderation to allow clean messages
    process.env.GEMINI_API_KEY = 'fake-test-key';
    const originalFetch = globalThis.fetch;
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '{"allowed": true}' }] } }],
      }),
    });

    try {
      for (let i = 1; i <= 5; i += 1) {
        const res = await request(app)
          .post(`/api/matches/${MATCH_ID}/chat`)
          .set('Authorization', `Bearer ${user1}`)
          .send({ text: `Great shot ${i}!` });
        expect(res.status).toBe(201);
      }

      // 6th message within 10s -> 429
      const limited = await request(app)
        .post(`/api/matches/${MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${user1}`)
        .send({ text: 'Message 6' });
      expect(limited.status).toBe(429);

      // Different user is NOT rate-limited
      const otherUser = await request(app)
        .post(`/api/matches/${MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${user2}`)
        .send({ text: 'Go India!' });
      expect(otherUser.status).toBe(201);
    } finally {
      globalThis.fetch = originalFetch;
      delete process.env.GEMINI_API_KEY;
    }
  });
});

describe('AI Ask Contract', () => {
  test('Returns grounded answers from match data and refuses unsupported questions', async () => {
    await seedMatch();
    const { token } = await signupAndGetToken('Fan', 'ask@test.com');

    await Ball.insertMany([
      { matchId: MATCH_ID, seq: 1, innings: 1, over: 0, ball: 1, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 6, totalRuns: 6, isLegal: true, commentary: 'Six!' },
      { matchId: MATCH_ID, seq: 2, innings: 1, over: 0, ball: 2, batsman: 'R. Sharma', bowler: 'P. Cummins', runs: 0, totalRuns: 0, isWicket: true, isLegal: true, commentary: 'Wicket!' },
    ]);

    const topScorerRes = await request(app)
      .post(`/api/matches/${MATCH_ID}/ask`)
      .set('Authorization', `Bearer ${token}`)
      .send({ question: 'Who is the top scorer?' });
    expect(topScorerRes.status).toBe(200);
    expect(topScorerRes.body.answer).toContain('R. Sharma');
    expect(topScorerRes.body.answer).toContain('6');

    const unsupportedRes = await request(app)
      .post(`/api/matches/${MATCH_ID}/ask`)
      .set('Authorization', `Bearer ${token}`)
      .send({ question: 'What is the weather forecast tomorrow?' });
    expect(unsupportedRes.status).toBe(200);
    expect(unsupportedRes.body.answer).toBe(INSUFFICIENT_DATA_MESSAGE);
  });
});

