const { WebSocketServer, WebSocket } = require('ws');
const { URL } = require('url');
const Match = require('../models/Match');
const Ball = require('../models/Ball');

const MAX_REPLAY_BUFFER = 500;
const HEARTBEAT_INTERVAL_MS = 30000;

// Map<matchId, Set<ClientState>>
const subscriptions = new Map();
let wssInstance = null;

const serializeBall = (ball) => {
  const plain = typeof ball.toObject === 'function' ? ball.toObject() : ball;
  return {
    type: 'ball',
    ...plain,
    seq: plain.seq,
  };
};

const safeSend = (client, payload) => {
  if (client.ws.readyState !== WebSocket.OPEN) return false;
  if (payload.seq <= client.lastSentSeq) return false;

  client.ws.send(JSON.stringify(payload));
  client.lastSentSeq = payload.seq;
  return true;
};

const addClient = (matchId, client) => {
  if (!subscriptions.has(matchId)) {
    subscriptions.set(matchId, new Set());
  }
  subscriptions.get(matchId).add(client);
};

const removeClient = (matchId, client) => {
  const bucket = subscriptions.get(matchId);
  if (!bucket) return;
  bucket.delete(client);
  client.replayBuffer.length = 0;
  if (bucket.size === 0) {
    subscriptions.delete(matchId);
  }
};

const broadcastBall = (matchId, ball) => {
  const bucket = subscriptions.get(matchId);
  if (!bucket || bucket.size === 0) return;

  const payload = serializeBall(ball);

  for (const client of bucket) {
    if (client.ws.readyState !== WebSocket.OPEN) {
      continue;
    }

    if (client.isReplaying) {
      if (client.replayBuffer.length < MAX_REPLAY_BUFFER) {
        client.replayBuffer.push(payload);
      }
      continue;
    }

    safeSend(client, payload);
  }
};

const broadcastLeaderboard = (matchId, leaderboard, meta = {}) => {
  const bucket = subscriptions.get(matchId);
  if (!bucket || bucket.size === 0) return;

  const message = JSON.stringify({
    type: 'leaderboard',
    matchId,
    leaderboard,
    ...meta,
  });

  for (const client of bucket) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(message);
    }
  }
};

const broadcastReset = (matchId) => {
  const bucket = subscriptions.get(matchId);
  if (!bucket || bucket.size === 0) return;

  const message = JSON.stringify({
    type: 'reset',
    matchId,
  });

  for (const client of bucket) {
    client.lastSentSeq = 0;
    client.replayBuffer.length = 0;
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(message);
    }
  }
};

const broadcastChat = (matchId, chatMessage) => {
  const bucket = subscriptions.get(matchId);
  if (!bucket || bucket.size === 0) return;

  const plain =
    typeof chatMessage.toObject === 'function'
      ? chatMessage.toObject()
      : chatMessage;

  const message = JSON.stringify({
    type: 'chat',
    matchId,
    message: {
      id: plain._id ? String(plain._id) : undefined,
      matchId: plain.matchId,
      userId: plain.userId ? String(plain.userId) : undefined,
      username: plain.username,
      text: plain.text,
      createdAt: plain.createdAt,
    },
  });

  for (const client of bucket) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(message);
    }
  }
};

const parseQuery = (reqUrl) => {
  const parsed = new URL(reqUrl, 'http://localhost');
  const matchId = parsed.searchParams.get('matchId');
  const sinceRaw = parsed.searchParams.get('since');

  if (!matchId || !matchId.trim()) {
    return { error: 'Missing required query parameter: matchId' };
  }

  let since = 0;
  if (sinceRaw !== null && sinceRaw !== '') {
    if (!/^\d+$/.test(sinceRaw)) {
      return { error: 'Query parameter "since" must be a non-negative integer' };
    }
    since = Number(sinceRaw);
    if (!Number.isSafeInteger(since) || since < 0) {
      return { error: 'Query parameter "since" is out of range' };
    }
  }

  return { matchId: matchId.trim(), since };
};

const initMatchWebSocket = (server, options = {}) => {
  const findMatch = options.findMatch || ((id) => Match.findById(id).lean());
  const fetchMissedBalls =
    options.fetchMissedBalls ||
    ((matchId, since) =>
      Ball.find({ matchId, seq: { $gt: since } })
        .sort({ seq: 1 })
        .lean());

  const wss = new WebSocketServer({ server, path: '/ws' });
  wssInstance = wss;

  // Heartbeat / ping-pong to detect dead connections
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, options.heartbeatIntervalMs || HEARTBEAT_INTERVAL_MS);

  wss.on('close', () => {
    clearInterval(heartbeat);
  });

  wss.on('connection', async (ws, req) => {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    const { matchId, since, error } = parseQuery(req.url || '');
    if (error) {
      ws.close(1008, error);
      return;
    }

    // 1. Register client and begin buffering live events immediately
    const client = {
      ws,
      matchId,
      isReplaying: true,
      replayBuffer: [],
      lastSentSeq: since,
    };
    addClient(matchId, client);

    ws.on('close', () => removeClient(matchId, client));
    ws.on('error', () => removeClient(matchId, client));

    try {
      // 2. Validate match exists
      const match = await findMatch(matchId);
      if (!match) {
        removeClient(matchId, client);
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1008, `Invalid matchId: ${matchId}`);
        }
        return;
      }

      // 3. Fetch and send missed persisted balls in ascending seq order.
      // If client holds a stale `since` from before a demo match reset,
      // notify the client to reset and replay from seq 1.
      let missedBalls = await fetchMissedBalls(matchId, since);
      if (since > 0 && missedBalls.length === 0) {
        const allFromStart = await fetchMissedBalls(matchId, 0);
        const latestSeq = allFromStart.length > 0 ? allFromStart[allFromStart.length - 1].seq : 0;
        if (latestSeq < since) {
          client.lastSentSeq = 0;
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'reset', matchId }));
          }
          missedBalls = allFromStart;
        }
      }
      if (ws.readyState !== WebSocket.OPEN) {
        removeClient(matchId, client);
        return;
      }

      for (const ball of missedBalls) {
        safeSend(client, serializeBall(ball));
      }

      // 4. Flush buffered live events in ascending seq order without duplicates
      while (client.replayBuffer.length > 0) {
        const pending = client.replayBuffer.splice(0, client.replayBuffer.length);
        pending.sort((a, b) => a.seq - b.seq);
        for (const payload of pending) {
          safeSend(client, payload);
        }
      }

      // 5. Switch to normal live delivery
      client.isReplaying = false;
    } catch (err) {
      console.error(`WebSocket replay error for match "${matchId}": ${err.message}`);
      removeClient(matchId, client);
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1011, 'Failed to replay missed deliveries');
      }
    }
  });

  return wss;
};

const getSubscriptionCount = (matchId) => {
  const bucket = subscriptions.get(matchId);
  return bucket ? bucket.size : 0;
};

module.exports = {
  initMatchWebSocket,
  broadcastBall,
  broadcastLeaderboard,
  broadcastChat,
  broadcastReset,
  getSubscriptionCount,
  getWss: () => wssInstance,
};
