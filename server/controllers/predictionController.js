const Match = require('../models/Match');
const Ball = require('../models/Ball');
const Prediction = require('../models/Prediction');
const {
  VALID_BUCKETS,
  getLeaderboard,
} = require('../services/predictionServices');

// @desc    Submit a run prediction for an upcoming over
// @route   POST /api/matches/:id/predictions
// @access  Private (authenticated fan/admin)
const submitPrediction = async (req, res, next) => {
  try {
    const { id: matchId } = req.params;
    const { innings, over, bucket } = req.body || {};

    if (![1, 2].includes(innings)) {
      res.status(400);
      return next(new Error('innings must be 1 or 2'));
    }

    if (!Number.isInteger(over) || over < 0) {
      res.status(400);
      return next(new Error('over must be a non-negative integer'));
    }

    if (!VALID_BUCKETS.includes(bucket)) {
      res.status(400);
      return next(
        new Error(`bucket must be one of: ${VALID_BUCKETS.join(', ')}`)
      );
    }

    const match = await Match.findById(matchId).lean();
    if (!match) {
      res.status(404);
      return next(new Error(`Match not found: ${matchId}`));
    }

    if (match.status === 'completed') {
      res.status(409);
      return next(new Error('Predictions are closed: match is completed'));
    }

    if (over >= (match.oversLimit || 20)) {
      res.status(400);
      return next(
        new Error(`over must be less than match oversLimit (${match.oversLimit || 20})`)
      );
    }

    // Lock predictions once the specified over has started (any ball in that over or later)
    const alreadyStarted = await Ball.exists({
      matchId,
      innings,
      over: { $gte: over },
    });

    if (alreadyStarted) {
      res.status(409);
      return next(
        new Error(`Predictions are locked: innings ${innings}, over ${over} has already started`)
      );
    }

    const prediction = await Prediction.create({
      userId: req.user._id,
      matchId,
      innings,
      over,
      bucket,
    });

    return res.status(201).json({
      prediction: {
        id: prediction._id.toString(),
        matchId: prediction.matchId,
        innings: prediction.innings,
        over: prediction.over,
        bucket: prediction.bucket,
        scored: prediction.scored,
        points: prediction.points,
      },
    });
  } catch (error) {
    if (error.code === 11000) {
      res.status(409);
      return next(
        new Error('You have already submitted a prediction for this match, innings, and over')
      );
    }
    return next(error);
  }
};

// @desc    Get live leaderboard for a match
// @route   GET /api/matches/:id/leaderboard
// @access  Public
const getMatchLeaderboard = async (req, res, next) => {
  try {
    const { id: matchId } = req.params;

    const match = await Match.findById(matchId).lean();
    if (!match) {
      res.status(404);
      return next(new Error(`Match not found: ${matchId}`));
    }

    const leaderboard = await getLeaderboard(matchId);
    return res.status(200).json({ matchId, leaderboard });
  } catch (error) {
    return next(error);
  }
};

module.exports = { submitPrediction, getMatchLeaderboard };
