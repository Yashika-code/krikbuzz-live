const http = require('http');
const WebSocket = require('ws');
const app = require('../app');
const Match = require('../models/Match');
const Ball = require('../models/Ball');
const { initMatchWebSocket } = require('../sockets/matchSocket');
const { generateNextBall } = require('../services/simulator');
const { connectTestDB, clearTestDB, closeTestDB } = require('./setup');

const MATCH_ID = 'ws-test-match';

const waitForOpen = (ws) =>
  new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });

const connectClient = async (port, matchId, since = 0) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${matchId}&since=${since}`);
  const messages = [];
  ws.on('message', (data) => {
    const parsed = JSON.parse(data.toString());
    messages.push({ receivedAt: Date.now(), payload: parsed });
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

describe('WebSocket Contract & 50-Client Performance', () => {
  let server;
  let wss;
  let port;

  beforeAll(async () => {
    await connectTestDB();
    server = http.createServer(app);
    wss = initMatchWebSocket(server, { heartbeatIntervalMs: 60000 });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
  }, 60000);

  beforeEach(async () => {
    await clearTestDB();
    await Match.create({
      _id: MATCH_ID,
      title: 'WS Perf Match',
      teamA: 'India',
      teamB: 'Australia',
      oversLimit: 20,
      status: 'live',
      teamAPlayers: ['R. Sharma', 'V. Kohli', 'S. Yadav'],
      teamBPlayers: ['P. Cummins', 'M. Starc'],
    });
  });

  afterAll(async () => {
    if (wss) {
      await new Promise((resolve) => wss.close(resolve));
    }
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await closeTestDB();
  }, 30000);

  test('50 concurrent clients receive every ball within 1s in strict increasing seq order', async () => {
    const CLIENT_COUNT = 50;
    const BALL_COUNT = 5;

    const clients = await Promise.all(
      Array.from({ length: CLIENT_COUNT }, () => connectClient(port, MATCH_ID, 0))
    );

    const latenciesMs = [];

    for (let i = 1; i <= BALL_COUNT; i += 1) {
      const sentAt = Date.now();
      const ball = await generateNextBall(MATCH_ID);
      expect(ball.seq).toBe(i);

      await Promise.all(
        clients.map(async (c) => {
          const received = await waitForBalls(c.messages, i, 2000);
          const match = received.find((m) => m.payload.seq === i);
          expect(match).toBeDefined();
          expect(match.payload.type).toBe('ball');
          latenciesMs.push(match.receivedAt - sentAt);
        })
      );
    }

    // Verify ordering and zero duplicates on every client
    for (const c of clients) {
      const seqs = c.messages
        .filter((m) => m.payload.type === 'ball')
        .map((m) => m.payload.seq);
      expect(seqs).toEqual([1, 2, 3, 4, 5]);
      c.ws.close();
    }

    latenciesMs.sort((a, b) => a - b);
    const maxLatency = latenciesMs[latenciesMs.length - 1];
    const avgLatency = latenciesMs.reduce((a, b) => a + b, 0) / latenciesMs.length;
    const p95Latency = latenciesMs[Math.floor(latenciesMs.length * 0.95)];

    console.log(
      `[PERF] 50 WS clients x ${BALL_COUNT} balls | avg=${avgLatency.toFixed(1)}ms p95=${p95Latency}ms max=${maxLatency}ms`
    );

    expect(maxLatency).toBeLessThan(1000);
  }, 20000);

  test('Disconnect and reconnect with last received seq replays missed balls in exact order', async () => {
    // Emit balls 1, 2
    await generateNextBall(MATCH_ID);
    await generateNextBall(MATCH_ID);

    const first = await connectClient(port, MATCH_ID, 0);
    const initial = await waitForBalls(first.messages, 2);
    const lastSeq = initial[initial.length - 1].payload.seq;
    expect(lastSeq).toBe(2);

    // Disconnect client
    first.ws.close();

    // Emit balls 3, 4, 5 while disconnected
    await generateNextBall(MATCH_ID);
    await generateNextBall(MATCH_ID);
    await generateNextBall(MATCH_ID);

    // Reconnect using lastSeq=2
    const second = await connectClient(port, MATCH_ID, lastSeq);
    const replayed = await waitForBalls(second.messages, 3);
    const replayedSeqs = replayed.map((m) => m.payload.seq);
    expect(replayedSeqs).toEqual([3, 4, 5]);
    expect(replayed.every((m) => m.payload.type === 'ball')).toBe(true);

    second.ws.close();
  });

  test('Simulator lock prevents duplicate seqs under concurrent generateNextBall calls', async () => {
    const results = await Promise.all([
      generateNextBall(MATCH_ID),
      generateNextBall(MATCH_ID),
      generateNextBall(MATCH_ID),
      generateNextBall(MATCH_ID),
      generateNextBall(MATCH_ID),
    ]);

    const seqs = results.map((b) => b.seq).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2, 3, 4, 5]);

    const stored = await Ball.find({ matchId: MATCH_ID }).sort({ seq: 1 }).lean();
    expect(stored.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5]);
  });
});

