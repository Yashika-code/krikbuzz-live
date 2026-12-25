const Match = require('../models/Match');
const Ball = require('../models/Ball');
const Chat = require('../models/Chat');
const { MAX_CHAT_LENGTH } = require('../models/Chat');
const { calculateScoreboard } = require('../utils/scoreCalculator');
const { generateNextBall } = require('../services/simulator');
const {
  submitPrediction,
  getMatchLeaderboard,
} = require('../services/predictionServices');
const { moderateMessage } = require('../services/moderationService');
const { askMatchQuestion } = require('../services/askMatchService');
const { broadcastChat } = require('../sockets/matchSocket');

// @desc    Get all matches with live scoreboard derived from stored balls
// @route   GET /api/matches
// @access  Public
const getMatches = async (req, res, next) => {
  try {
    const matches = await Match.find().sort({ createdAt: -1 }).lean();

    const enriched = await Promise.all(
      matches.map(async (match) => {
        const balls = await Ball.find({ matchId: match._id })
          .sort({ seq: 1 })
          .lean();
        const scoreboard = calculateScoreboard(balls, match);
        return {
          ...match,
          id: match._id,
          scoreboard,
        };
      })
    );

    return res.status(200).json({ matches: enriched });
  } catch (error) {
    return next(error);
  }
};

// @desc    Get balls for a match after a given sequence number
// @route   GET /api/matches/:id/balls?since=<seq>
// @access  Public
const getMatchBalls = async (req, res, next) => {
  try {
    const { id } = req.params;
    const sinceParam = req.query.since;
    const since = sinceParam !== undefined ? Number(sinceParam) : 0;

    if (!Number.isInteger(since) || since < 0) {
      res.status(400);
      return next(new Error('Query parameter "since" must be a non-negative integer'));
    }

    const match = await Match.findById(id).lean();
    if (!match) {
      res.status(404);
      return next(new Error(`Match not found: ${id}`));
    }

    const balls = await Ball.find({
      matchId: id,
      seq: { $gt: since },
    })
      .sort({ seq: 1 })
      .lean();

    return res.status(200).json({ balls });
  } catch (error) {
    return next(error);
  }
};

// @desc    Trigger a single simulated delivery (admin only)
// @route   POST /api/matches/:id/simulate
// @access  Private/Admin
const simulateBall = async (req, res, next) => {
  try {
    const { id } = req.params;
    const ball = await generateNextBall(id);

    if (!ball) {
      return res.status(200).json({
        message: 'Match is already completed',
        ball: null,
      });
    }

    return res.status(201).json({ ball });
  } catch (error) {
    if (error.statusCode) {
      res.status(error.statusCode);
    }
    return next(error);
  }
};

// @desc    Submit a prediction for a match innings and over
// @route   POST /api/matches/:id/predictions
// @access  Private
const createPrediction = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { innings, over, bucket } = req.body || {};

    const prediction = await submitPrediction({
      userId: req.user._id,
      matchId: id,
      innings: Number(innings),
      over: Number(over),
      bucket,
    });

    return res.status(201).json({ prediction });
  } catch (error) {
    if (error.statusCode) {
      res.status(error.statusCode);
    }
    return next(error);
  }
};

// @desc    Get live prediction leaderboard for a match
// @route   GET /api/matches/:id/leaderboard
// @access  Public
const getLeaderboard = async (req, res, next) => {
  try {
    const { id } = req.params;
    const match = await Match.findById(id).lean();
    if (!match) {
      res.status(404);
      return next(new Error(`Match not found: ${id}`));
    }

    const leaderboard = await getMatchLeaderboard(id);
    return res.status(200).json({ matchId: id, leaderboard });
  } catch (error) {
    return next(error);
  }
};

// In-memory sliding-window rate limiter: 5 chat messages per 10 seconds per user
const CHAT_RATE_LIMIT_MAX = 5;
const CHAT_RATE_LIMIT_WINDOW_MS = 10 * 1000;
const chatTimestampsByUser = new Map();

const chatRateLimiter = (req, res, next) => {
  const userId = req.user ? String(req.user._id) : null;
  if (!userId) {
    res.status(401);
    return next(new Error('Not authorized'));
  }

  const now = Date.now();
  const windowStart = now - CHAT_RATE_LIMIT_WINDOW_MS;
  const recent = (chatTimestampsByUser.get(userId) || []).filter(
    (ts) => ts > windowStart
  );

  if (recent.length >= CHAT_RATE_LIMIT_MAX) {
    res.status(429);
    res.set('Retry-After', String(Math.ceil(CHAT_RATE_LIMIT_WINDOW_MS / 1000)));
    return next(
      new Error('Rate limit exceeded: maximum 5 messages per 10 seconds')
    );
  }

  recent.push(now);
  chatTimestampsByUser.set(userId, recent);
  return next();
};

// @desc    Post a moderated fan chat message
// @route   POST /api/matches/:id/chat
// @access  Private
const postChatMessage = async (req, res, next) => {
  try {
    const { id } = req.params;
    const rawText = req.body?.text;

    if (typeof rawText !== 'string') {
      res.status(400);
      return next(new Error('Field "text" must be a string'));
    }

    const text = rawText.trim();
    if (!text) {
      res.status(400);
      return next(new Error('Message text cannot be empty'));
    }

    if (text.length > MAX_CHAT_LENGTH) {
      res.status(400);
      return next(
        new Error(`Message text cannot exceed ${MAX_CHAT_LENGTH} characters`)
      );
    }

    const match = await Match.findById(id).lean();
    if (!match) {
      res.status(404);
      return next(new Error(`Match not found: ${id}`));
    }

    const moderation = await moderateMessage(text);
    if (!moderation.allowed) {
      res.status(moderation.statusCode || 422);
      return next(new Error(moderation.reason || 'Message rejected'));
    }

    // Persist approved message independently of WebSocket connections
    const chat = await Chat.create({
      matchId: id,
      userId: req.user._id,
      username: req.user.name || req.user.email || 'Fan',
      text,
    });

    // Broadcast approved message to all connected fans of this match
    broadcastChat(id, chat);

    return res.status(201).json({
      message: {
        id: String(chat._id),
        matchId: chat.matchId,
        userId: String(chat.userId),
        username: chat.username,
        text: chat.text,
        createdAt: chat.createdAt,
      },
    });
  } catch (error) {
    if (error.statusCode) {
      res.status(error.statusCode);
    }
    return next(error);
  }
};

// @desc    Ask a grounded question about a match
// @route   POST /api/matches/:id/ask
// @access  Private
const askMatch = async (req, res, next) => {
  try {
    const { id } = req.params;
    const rawQuestion = req.body?.question;

    if (typeof rawQuestion !== 'string' || !rawQuestion.trim()) {
      res.status(400);
      return next(new Error('Field "question" must be a non-empty string'));
    }

    const question = rawQuestion.trim();
    if (question.length > 300) {
      res.status(400);
      return next(new Error('Question cannot exceed 300 characters'));
    }

    const result = await askMatchQuestion(id, question);
    return res.status(200).json({ answer: result.answer });
  } catch (error) {
    if (error.statusCode) {
      res.status(error.statusCode);
    }
    return next(error);
  }
};

module.exports = {
  getMatches,
  getMatchBalls,
  simulateBall,
  createPrediction,
  getLeaderboard,
  chatRateLimiter,
  postChatMessage,
  askMatch,
  _resetChatRateLimiter: () => chatTimestampsByUser.clear(),
};
