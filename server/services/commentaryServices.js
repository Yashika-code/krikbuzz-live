const Ball = require('../models/Ball');
const { callGemini } = require('./aiService');

const pickRandom = (items) => items[Math.floor(Math.random() * items.length)];

// Prevents duplicate concurrent AI commentary generation for the same ball
const inFlightBallIds = new Set();

const BALL_COMMENTARY_SYSTEM_PROMPT =
  'You are a concise cricket commentator. Write exactly ONE short commentary sentence ' +
  'describing ONLY the provided ball data. Do not invent players, runs, wickets, shot types ' +
  'that contradict the data, or match events not present in the input.';

/**
 * Deterministic fallback commentary generated synchronously from ball data.
 * Used immediately when storing/broadcasting a ball and if Gemini fails.
 */
const generateCommentary = ({ batsman, bowler, runs, extraType, isWicket }) => {
  if (extraType === 'wide') {
    return pickRandom([
      `Wide ball! ${bowler} drifts down the leg side, 1 extra run.`,
      `Too wide outside off from ${bowler}. Umpire signals a wide.`,
    ]);
  }

  if (extraType === 'noball') {
    if (runs > 0) {
      return `No-ball! ${bowler} oversteps and ${batsman} punishes it for ${runs} run${runs > 1 ? 's' : ''}!`;
    }
    return `No-ball called against ${bowler} for overstepping! Free hit coming up.`;
  }

  if (isWicket) {
    return pickRandom([
      `WICKET! ${bowler} strikes! ${batsman} has to walk back to the pavilion.`,
      `OUT! Clean bowled by ${bowler}! Huge breakthrough as ${batsman} departs.`,
      `WICKET! Caught in the deep! ${batsman} mistimes ${bowler}'s delivery.`,
    ]);
  }

  switch (runs) {
    case 0:
      return pickRandom([
        `Dot ball. Good length from ${bowler}, solidly defended by ${batsman}.`,
        `No run. ${batsman} plays it straight to the fielder.`,
      ]);
    case 1:
      return `${batsman} nudges it into the gap for a quick single.`;
    case 2:
      return `Good running! ${batsman} pushes ${bowler} through the covers for 2 runs.`;
    case 3:
      return `Well timed into the outfield! They scamper back for 3 runs.`;
    case 4:
      return pickRandom([
        `FOUR! Cracking shot by ${batsman}, races away to the boundary!`,
        `FOUR! ${bowler} bowls full and ${batsman} drives it gloriously through extra cover.`,
      ]);
    case 6:
      return pickRandom([
        `SIX! Massive strike by ${batsman} over long-on!`,
        `SIX! Out of the park! ${batsman} sends ${bowler} sailing into the stands!`,
      ]);
    default:
      return `${batsman} scores ${runs} runs off ${bowler}.`;
  }
};

/**
 * Generate one short AI commentary line based exclusively on the actual ball data
 * and update the stored Ball document asynchronously.
 * Never throws and never generates commentary repeatedly for the same ball.
 */
const generateAndPersistAICommentary = async (ball, options = {}) => {
  if (!ball || !ball._id) return null;
  const ballId = String(ball._id);

  if (ball.aiCommentaryGenerated || inFlightBallIds.has(ballId)) {
    return null;
  }

  inFlightBallIds.add(ballId);
  try {
    const ballFacts = {
      innings: ball.innings,
      over: ball.over,
      ball: ball.ball,
      batsman: ball.batsman,
      bowler: ball.bowler,
      runs: ball.runs,
      extras: ball.extras,
      extraType: ball.extraType,
      totalRuns: ball.totalRuns,
      isWicket: ball.isWicket,
      isLegal: ball.isLegal,
    };

    const result = await callGemini({
      systemInstruction: BALL_COMMENTARY_SYSTEM_PROMPT,
      prompt: `Ball data: ${JSON.stringify(ballFacts)}\nWrite one short commentary line.`,
      temperature: 0.2,
      maxOutputTokens: 60,
      ...(options.geminiOptions || {}),
    });

    if (!result.ok) {
      // Keep the deterministic fallback commentary already stored on the ball
      return null;
    }

    const aiLine = result.text.replace(/\s+/g, ' ').trim();
    if (!aiLine) return null;

    await Ball.findOneAndUpdate(
      { _id: ball._id, aiCommentaryGenerated: { $ne: true } },
      {
        $set: {
          commentary: aiLine,
          aiCommentaryGenerated: true,
        },
      }
    );

    return aiLine;
  } catch {
    return null;
  } finally {
    inFlightBallIds.delete(ballId);
  }
};

module.exports = {
  generateCommentary,
  generateAndPersistAICommentary,
};
