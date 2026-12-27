const Match = require('../models/Match');
const Ball = require('../models/Ball');
const Prediction = require('../models/Prediction');
const { calculateInningsStats } = require('../utils/scoreCalculator');
const {
  generateCommentary,
  generateAndPersistAICommentary,
} = require('./commentaryServices');
const {
  broadcastBall,
  broadcastLeaderboard,
  broadcastReset,
} = require('../sockets/matchSocket');
const {
  scoreOverPredictions,
  getMatchLeaderboard,
} = require('./predictionServices');

const DEMO_MATCH_ID = 'demo';
const MAX_WICKETS = 10;

const DEFAULT_DEMO_MATCH = {
  _id: DEMO_MATCH_ID,
  title: 'Krikbuzz Live Demo: India vs Australia',
  teamA: 'India',
  teamB: 'Australia',
  venue: 'Mumbai Wankhede Stadium',
  oversLimit: 20,
  status: 'live',
  teamAPlayers: [
    'R. Sharma',
    'Y. Jaiswal',
    'V. Kohli',
    'S. Yadav',
    'R. Pant',
    'H. Pandya',
    'R. Jadeja',
    'A. Patel',
    'J. Bumrah',
    'M. Siraj',
    'A. Singh',
  ],
  teamBPlayers: [
    'T. Head',
    'M. Marsh',
    'S. Smith',
    'G. Maxwell',
    'M. Stoinis',
    'J. Inglis',
    'P. Cummins',
    'M. Starc',
    'A. Zampa',
    'J. Hazlewood',
    'S. Abbott',
  ],
};

// In-process concurrency locks and simulator timers keyed by matchId
const matchLocks = new Map();
const activeSimulators = new Map();

// Weighted delivery outcomes: dot, 1, 2, 3, 4, 6, wicket, wide, noball
const OUTCOMES = [
  { type: 'dot', weight: 28, runs: 0, extras: 0, extraType: null, isWicket: false, isLegal: true },
  { type: 'single', weight: 24, runs: 1, extras: 0, extraType: null, isWicket: false, isLegal: true },
  { type: 'double', weight: 12, runs: 2, extras: 0, extraType: null, isWicket: false, isLegal: true },
  { type: 'triple', weight: 3, runs: 3, extras: 0, extraType: null, isWicket: false, isLegal: true },
  { type: 'four', weight: 12, runs: 4, extras: 0, extraType: null, isWicket: false, isLegal: true },
  { type: 'six', weight: 7, runs: 6, extras: 0, extraType: null, isWicket: false, isLegal: true },
  { type: 'wicket', weight: 6, runs: 0, extras: 0, extraType: null, isWicket: true, isLegal: true },
  { type: 'wide', weight: 5, runs: 0, extras: 1, extraType: 'wide', isWicket: false, isLegal: false },
  { type: 'noball', weight: 3, runs: 0, extras: 1, extraType: 'noball', isWicket: false, isLegal: false },
];

const pickOutcome = () => {
  const totalWeight = OUTCOMES.reduce((sum, o) => sum + o.weight, 0);
  let r = Math.random() * totalWeight;
  for (const outcome of OUTCOMES) {
    r -= outcome.weight;
    if (r <= 0) return outcome;
  }
  return OUTCOMES[0];
};

const ensureDemoMatch = async () => {
  return withMatchLock(DEMO_MATCH_ID, async () => {
    const match = await Match.findByIdAndUpdate(
      DEMO_MATCH_ID,
      { $setOnInsert: DEFAULT_DEMO_MATCH },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    // Only reset when the existing match is strictly the completed demo match.
    // Preserve active ('live') and 'upcoming' matches untouched.
    if (match._id === DEMO_MATCH_ID && match.status === 'completed') {
      await Ball.deleteMany({ matchId: DEMO_MATCH_ID });
      await Prediction.deleteMany({ matchId: DEMO_MATCH_ID });

      const { _id, ...resetFields } = DEFAULT_DEMO_MATCH;
      const resetMatch = await Match.findOneAndUpdate(
        { _id: DEMO_MATCH_ID, status: 'completed' },
        { $set: { ...resetFields, status: 'live' } },
        { returnDocument: 'after' }
      );

      broadcastReset(DEMO_MATCH_ID);
      console.log(`Demo match "${DEMO_MATCH_ID}" was completed and has been reset to live.`);
      return resetMatch || match;
    }

    return match;
  });
};

const withMatchLock = async (matchId, fn) => {
  const prev = matchLocks.get(matchId) || Promise.resolve();
  let release;
  const next = new Promise((resolve) => {
    release = resolve;
  });
  matchLocks.set(matchId, prev.then(() => next));

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (matchLocks.get(matchId) === next) {
      matchLocks.delete(matchId);
    }
  }
};

const buildNextDelivery = (match, existingBalls) => {
  const oversLimit = match.oversLimit || 20;
  const maxLegalBalls = oversLimit * 6;

  const innings1Balls = existingBalls.filter((b) => b.innings === 1);
  const innings2Balls = existingBalls.filter((b) => b.innings === 2);

  const innings1Stats = calculateInningsStats(innings1Balls);
  const innings2Stats = calculateInningsStats(innings2Balls);

  const innings1Complete =
    innings1Stats.legalBalls >= maxLegalBalls ||
    innings1Stats.totalWickets >= MAX_WICKETS;

  let innings = 1;
  let activeStats = innings1Stats;

  if (innings1Complete) {
    const innings2Complete =
      innings2Stats.legalBalls >= maxLegalBalls ||
      innings2Stats.totalWickets >= MAX_WICKETS ||
      innings2Stats.totalRuns > innings1Stats.totalRuns;

    if (innings2Complete) {
      return { completed: true };
    }

    innings = 2;
    activeStats = innings2Stats;
  }

  const battingPlayers =
    innings === 1 ? match.teamAPlayers : match.teamBPlayers;
  const bowlingPlayers =
    innings === 1 ? match.teamBPlayers : match.teamAPlayers;

  const outcome = pickOutcome();
  const prevLegalBalls = activeStats.legalBalls;
  const newLegalBalls = outcome.isLegal ? prevLegalBalls + 1 : prevLegalBalls;

  // Illegal deliveries do NOT advance the over/ball count
  const over = Math.floor(prevLegalBalls / 6);
  const ball = outcome.isLegal ? (prevLegalBalls % 6) + 1 : prevLegalBalls % 6;

  // If this delivery completes the 6th legal ball, over stays at current over index, ball is 6
  const batsmanIndex = Math.min(activeStats.totalWickets, battingPlayers.length - 1);
  const bowlerIndex = Math.floor(prevLegalBalls / 6) % Math.max(bowlingPlayers.length, 1);

  const batsman = battingPlayers[batsmanIndex] || 'Batsman';
  const bowler = bowlingPlayers[bowlerIndex] || 'Bowler';

  const lastSeq = existingBalls.length > 0 ? existingBalls[existingBalls.length - 1].seq : 0;
  const seq = lastSeq + 1;

  const commentary = generateCommentary({
    batsman,
    bowler,
    runs: outcome.runs,
    extraType: outcome.extraType,
    isWicket: outcome.isWicket,
  });

  const nextCompleted =
    innings === 2 &&
    (newLegalBalls >= maxLegalBalls ||
      activeStats.totalWickets + (outcome.isWicket ? 1 : 0) >= MAX_WICKETS ||
      activeStats.totalRuns + outcome.runs + outcome.extras > innings1Stats.totalRuns);

  return {
    completed: false,
    matchCompleted: nextCompleted,
    ballData: {
      matchId: match._id,
      seq,
      innings,
      over,
      ball,
      batsman,
      bowler,
      runs: outcome.runs,
      extras: outcome.extras,
      extraType: outcome.extraType,
      totalRuns: outcome.runs + outcome.extras,
      isWicket: outcome.isWicket,
      isLegal: outcome.isLegal,
      commentary,
    },
  };
};

const generateNextBall = async (matchId) => {
  return withMatchLock(matchId, async () => {
    const match = await Match.findById(matchId);
    if (!match) {
      const error = new Error(`Match not found: ${matchId}`);
      error.statusCode = 404;
      throw error;
    }

    const existingBalls = await Ball.find({ matchId }).sort({ seq: 1 }).lean();
    const result = buildNextDelivery(match, existingBalls);

    if (result.completed) {
      if (match.status !== 'completed') {
        match.status = 'completed';
        await match.save();
      }
      return null;
    }

    const createdBall = await Ball.create(result.ballData);
    broadcastBall(matchId, createdBall);

    // Fire-and-forget AI commentary generation (never blocks storage or broadcasting)
    setImmediate(() => {
      generateAndPersistAICommentary(createdBall).catch(() => {});
    });

    // Score predictions when the 6th legal delivery completes an over
    if (createdBall.isLegal && createdBall.ball === 6) {
      try {
        const scoringResult = await scoreOverPredictions(
          matchId,
          createdBall.innings,
          createdBall.over
        );
        if (scoringResult.scoredCount > 0) {
          const leaderboard = await getMatchLeaderboard(matchId);
          broadcastLeaderboard(matchId, leaderboard, {
            innings: createdBall.innings,
            over: createdBall.over,
            actualRuns: scoringResult.actualRuns,
            actualBucket: scoringResult.actualBucket,
          });
        }
      } catch (scoreError) {
        console.error(
          `Prediction scoring error for match "${matchId}" (inn ${createdBall.innings}, over ${createdBall.over}): ${scoreError.message}`
        );
      }
    }

    if (result.matchCompleted) {
      match.status = 'completed';
      await match.save();
    }

    return createdBall;
  });
};

const startSimulator = (matchId = DEMO_MATCH_ID, intervalMs = 3000) => {
  if (activeSimulators.has(matchId)) {
    return activeSimulators.get(matchId);
  }

  let inFlight = false;

  const timer = setInterval(async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      const ball = await generateNextBall(matchId);
      if (!ball) {
        stopSimulator(matchId);
        console.log(`Simulator stopped: match "${matchId}" completed.`);
      }
    } catch (error) {
      console.error(`Simulator error for match "${matchId}": ${error.message}`);
    } finally {
      inFlight = false;
    }
  }, intervalMs);

  activeSimulators.set(matchId, timer);
  console.log(`Ball simulator started for match "${matchId}" (every ${intervalMs}ms)`);
  return timer;
};

const stopSimulator = (matchId = DEMO_MATCH_ID) => {
  const timer = activeSimulators.get(matchId);
  if (timer) {
    clearInterval(timer);
    activeSimulators.delete(matchId);
  }
};

module.exports = {
  DEMO_MATCH_ID,
  ensureDemoMatch,
  buildNextDelivery,
  generateNextBall,
  startSimulator,
  stopSimulator,
};
