const Prediction = require('../models/Prediction');
const { ALLOWED_BUCKETS } = require('../models/Prediction');
const Ball = require('../models/Ball');
const Match = require('../models/Match');
const User = require('../models/User');

const BUCKET_INDEX = {
  '0-5': 0,
  '6-10': 1,
  '11+': 2,
};

/**
 * Determine the scoring bucket for a given over's total runs.
 */
const getBucketForRuns = (runs) => {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
};

/**
 * Compute points earned for a predicted bucket against an actual bucket.
 * - Exact bucket: 10 points
 * - Adjacent bucket: 3 points
 * - Incorrect bucket: 0 points
 */
const calculatePoints = (predictedBucket, actualBucket) => {
  const predictedIdx = BUCKET_INDEX[predictedBucket];
  const actualIdx = BUCKET_INDEX[actualBucket];

  if (predictedIdx === undefined || actualIdx === undefined) {
    return 0;
  }

  const diff = Math.abs(predictedIdx - actualIdx);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
};

/**
 * Check whether the specified over in the given innings has already started.
 * An over has started if at least one ball document exists for
 * (matchId, innings, over >= targetOver), or if a later innings has started.
 */
const hasOverStarted = async (matchId, innings, over) => {
  const existingBall = await Ball.exists({
    matchId,
    $or: [
      { innings, over: { $gte: over } },
      { innings: { $gt: innings } },
    ],
  });
  return Boolean(existingBall);
};

/**
 * Submit a prediction for a specific match, innings, and over.
 * Uses the compound unique index on (userId, matchId, innings, over)
 * and checks whether the over has started both before and after insert
 * to prevent late submissions during simultaneous over transitions.
 */
const submitPrediction = async ({ userId, matchId, innings, over, bucket }) => {
  if (!ALLOWED_BUCKETS.includes(bucket)) {
    const error = new Error(
      `Invalid bucket "${bucket}". Allowed buckets: ${ALLOWED_BUCKETS.join(', ')}`
    );
    error.statusCode = 400;
    throw error;
  }

  if (![1, 2].includes(innings)) {
    const error = new Error('Field "innings" must be 1 or 2');
    error.statusCode = 400;
    throw error;
  }

  if (!Number.isInteger(over) || over < 0) {
    const error = new Error('Field "over" must be a non-negative integer');
    error.statusCode = 400;
    throw error;
  }

  const match = await Match.findById(matchId).lean();
  if (!match) {
    const error = new Error(`Match not found: ${matchId}`);
    error.statusCode = 404;
    throw error;
  }

  if (match.status === 'completed') {
    const error = new Error('Predictions are closed: match is completed');
    error.statusCode = 409;
    throw error;
  }

  if (over >= (match.oversLimit || 20)) {
    const error = new Error(
      `Invalid over ${over}: must be less than match overs limit (${match.oversLimit || 20})`
    );
    error.statusCode = 400;
    throw error;
  }

  // First lock check before attempting database insert
  const alreadyStarted = await hasOverStarted(matchId, innings, over);
  if (alreadyStarted) {
    const error = new Error(
      `Predictions locked: innings ${innings}, over ${over} has already started`
    );
    error.statusCode = 409;
    throw error;
  }

  let prediction;
  try {
    prediction = await Prediction.create({
      userId,
      matchId,
      innings,
      over,
      bucket,
    });
  } catch (err) {
    if (err && err.code === 11000) {
      const dupError = new Error(
        `Duplicate prediction: you already predicted innings ${innings}, over ${over}`
      );
      dupError.statusCode = 409;
      throw dupError;
    }
    throw err;
  }

  // Re-check after insert to eliminate the TOCTOU window during an over transition.
  // If a ball for this over (or later) landed concurrently, roll back the prediction.
  const startedDuringInsert = await hasOverStarted(matchId, innings, over);
  if (startedDuringInsert) {
    await Prediction.deleteOne({ _id: prediction._id });
    const lockError = new Error(
      `Predictions locked: innings ${innings}, over ${over} started during submission`
    );
    lockError.statusCode = 409;
    throw lockError;
  }

  return prediction;
};

/**
 * Score all unscored predictions for a completed over.
 * Uses conditional atomic updates (`scored: false`) so concurrent or repeated
 * scoring runs never double-score a prediction.
 */
const scoreOverPredictions = async (matchId, innings, over) => {
  const overBalls = await Ball.find({ matchId, innings, over }).lean();
  const legalBallsCount = overBalls.filter((b) => b.isLegal).length;

  // Do not score until the over is completed (6 legal deliveries)
  if (legalBallsCount < 6) {
    return { scoredCount: 0, actualRuns: null, actualBucket: null, skipped: true };
  }

  const actualRuns = overBalls.reduce((sum, b) => sum + (b.totalRuns || 0), 0);
  const actualBucket = getBucketForRuns(actualRuns);
  const scoredAt = new Date();

  const unscoredPredictions = await Prediction.find({
    matchId,
    innings,
    over,
    scored: false,
  }).lean();

  if (unscoredPredictions.length === 0) {
    return { scoredCount: 0, actualRuns, actualBucket, skipped: false };
  }

  let scoredCount = 0;

  for (const pred of unscoredPredictions) {
    const points = calculatePoints(pred.bucket, actualBucket);

    // Conditional update guarantees idempotency if scoring runs concurrently
    const updated = await Prediction.findOneAndUpdate(
      { _id: pred._id, scored: false },
      {
        $set: {
          actualRuns,
          actualBucket,
          points,
          scored: true,
          scoredAt,
        },
      },
      { new: true }
    );

    if (updated) {
      scoredCount += 1;
    }
  }

  return { scoredCount, actualRuns, actualBucket, skipped: false };
};

/**
 * Build the live leaderboard for a match ranked by total points.
 * Ties are handled consistently using standard competition ranking (1, 2, 2, 4)
 * with deterministic secondary sorting by exactHits desc, totalScored asc, userId asc.
 */
const getMatchLeaderboard = async (matchId) => {
  const aggregated = await Prediction.aggregate([
    {
      $match: {
        matchId,
        scored: true,
      },
    },
    {
      $group: {
        _id: '$userId',
        totalPoints: { $sum: { $ifNull: ['$points', 0] } },
        totalScored: { $sum: 1 },
        exactHits: {
          $sum: {
            $cond: [{ $eq: ['$points', 10] }, 1, 0],
          },
        },
        adjacentHits: {
          $sum: {
            $cond: [{ $eq: ['$points', 3] }, 1, 0],
          },
        },
      },
    },
    {
      $sort: {
        totalPoints: -1,
        exactHits: -1,
        totalScored: 1,
        _id: 1,
      },
    },
  ]);

  if (aggregated.length === 0) {
    return [];
  }

  const userIds = aggregated.map((row) => row._id);
  const users = await User.find({ _id: { $in: userIds } })
    .select('name email')
    .lean();
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  let currentRank = 0;
  let prevPoints = null;

  return aggregated.map((row, index) => {
    if (prevPoints === null || row.totalPoints !== prevPoints) {
      currentRank = index + 1;
      prevPoints = row.totalPoints;
    }

    const user = userMap.get(String(row._id));
    return {
      rank: currentRank,
      userId: String(row._id),
      name: user ? user.name : 'Unknown Fan',
      totalPoints: row.totalPoints,
      totalScored: row.totalScored,
      exactHits: row.exactHits,
      adjacentHits: row.adjacentHits,
    };
  });
};

module.exports = {
  ALLOWED_BUCKETS,
  getBucketForRuns,
  calculatePoints,
  hasOverStarted,
  submitPrediction,
  scoreOverPredictions,
  getMatchLeaderboard,
};
