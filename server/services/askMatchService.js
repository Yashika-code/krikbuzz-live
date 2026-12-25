const Match = require('../models/Match');
const Ball = require('../models/Ball');
const { calculateScoreboard } = require('../utils/scoreCalculator');
const { callGemini } = require('./aiService');

// System prompt kept strictly separate from data retrieval logic.
const ASK_MATCH_SYSTEM_PROMPT =
  'You are a grounded cricket match assistant for Krikbuzz Live. ' +
  'Answer the user question using ONLY the verified match facts provided in JSON. ' +
  'NEVER invent statistics, players, scores, or match events. ' +
  'NEVER use external cricket knowledge. ' +
  'If the provided match facts do not contain enough information to answer the question, ' +
  'explicitly reply that the available match data is insufficient to answer that question.';

const INSUFFICIENT_DATA_MESSAGE =
  'The available match data is insufficient to answer that question.';

/**
 * Deterministically compute verified match facts from stored MongoDB documents.
 * No LLM ever executes database queries or computes numerical statistics.
 */
const buildMatchFacts = (match, balls = []) => {
  const scoreboard = calculateScoreboard(balls, match);

  const battingStats = {};
  const bowlingStats = {};

  for (const b of balls) {
    // Batting stats (runs off the bat; legal balls + noballs count as balls faced)
    if (!battingStats[b.batsman]) {
      battingStats[b.batsman] = { name: b.batsman, runs: 0, ballsFaced: 0, isOut: false };
    }
    battingStats[b.batsman].runs += b.runs || 0;
    if (b.extraType !== 'wide') {
      battingStats[b.batsman].ballsFaced += 1;
    }
    if (b.isWicket) {
      battingStats[b.batsman].isOut = true;
    }

    // Bowling stats
    if (!bowlingStats[b.bowler]) {
      bowlingStats[b.bowler] = { name: b.bowler, wickets: 0, runsConceded: 0, legalBalls: 0 };
    }
    bowlingStats[b.bowler].runsConceded += b.totalRuns || 0;
    if (b.isWicket) {
      bowlingStats[b.bowler].wickets += 1;
    }
    if (b.isLegal) {
      bowlingStats[b.bowler].legalBalls += 1;
    }
  }

  const batters = Object.values(battingStats).sort(
    (a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced
  );
  const bowlers = Object.values(bowlingStats).sort(
    (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded
  );

  const totalWicketsAllInnings =
    (scoreboard.inningsSummary[1]?.totalWickets || 0) +
    (scoreboard.inningsSummary[2]?.totalWickets || 0);

  // Last over summary from the active innings
  const activeInningsBalls = balls.filter((b) => b.innings === scoreboard.innings);
  let lastOver = null;
  if (activeInningsBalls.length > 0) {
    const latestOverNum = activeInningsBalls[activeInningsBalls.length - 1].over;
    const overBalls = activeInningsBalls.filter((b) => b.over === latestOverNum);
    lastOver = {
      innings: scoreboard.innings,
      over: latestOverNum,
      runs: overBalls.reduce((sum, b) => sum + (b.totalRuns || 0), 0),
      wickets: overBalls.filter((b) => b.isWicket).length,
      deliveries: overBalls.map((b) => ({
        ball: b.ball,
        batsman: b.batsman,
        bowler: b.bowler,
        totalRuns: b.totalRuns,
        extraType: b.extraType,
        isWicket: b.isWicket,
      })),
    };
  }

  return {
    matchTitle: match.title,
    teamA: match.teamA,
    teamB: match.teamB,
    status: match.status,
    currentInnings: scoreboard.innings,
    battingTeam: scoreboard.battingTeam,
    bowlingTeam: scoreboard.bowlingTeam,
    currentScore: `${scoreboard.totalRuns}/${scoreboard.totalWickets}`,
    currentOvers: scoreboard.overs,
    currentRunRate: scoreboard.runRate,
    totalWicketsCurrentInnings: scoreboard.totalWickets,
    totalWicketsMatch: totalWicketsAllInnings,
    topScorer: batters.length > 0 ? batters[0] : null,
    topBowler: bowlers.length > 0 && bowlers[0].wickets > 0 ? bowlers[0] : null,
    batters,
    bowlers,
    lastOver,
    totalDeliveriesRecorded: balls.length,
  };
};

/**
 * Deterministic grounded answer builder used as a fallback when Gemini is
 * unavailable or unconfigured, ensuring accurate answers strictly from facts.
 */
const buildDeterministicAnswer = (question, facts) => {
  const q = question.toLowerCase();

  if (facts.totalDeliveriesRecorded === 0) {
    return INSUFFICIENT_DATA_MESSAGE;
  }

  if (/top scorer|highest scorer|most runs|leading run/.test(q)) {
    if (!facts.topScorer) return INSUFFICIENT_DATA_MESSAGE;
    return `${facts.topScorer.name} is the top scorer with ${facts.topScorer.runs} runs off ${facts.topScorer.ballsFaced} balls.`;
  }

  if (/most wickets|top bowler|best bowler|leading wicket/.test(q)) {
    if (!facts.topBowler) {
      return 'No wickets have fallen yet in this match.';
    }
    return `${facts.topBowler.name} has taken the most wickets with ${facts.topBowler.wickets} wicket${facts.topBowler.wickets === 1 ? '' : 's'} for ${facts.topBowler.runsConceded} runs.`;
  }

  if (/how many wickets|total wickets|wickets.*fallen/.test(q)) {
    return `${facts.totalWicketsMatch} wicket${facts.totalWicketsMatch === 1 ? ' has' : 's have'} fallen in the match (${facts.totalWicketsCurrentInnings} in the current innings).`;
  }

  if (/run rate|current rr/.test(q)) {
    return `The current run rate is ${facts.currentRunRate} (${facts.currentScore} in ${facts.currentOvers} overs).`;
  }

  if (/last over|previous over|recent over/.test(q)) {
    if (!facts.lastOver) return INSUFFICIENT_DATA_MESSAGE;
    return `In innings ${facts.lastOver.innings}, over ${facts.lastOver.over}: ${facts.lastOver.runs} runs and ${facts.lastOver.wickets} wicket${facts.lastOver.wickets === 1 ? '' : 's'} across ${facts.lastOver.deliveries.length} deliveries.`;
  }

  if (/how many runs|scored/.test(q)) {
    const matched = facts.batters.find((b) =>
      q.includes(b.name.toLowerCase()) ||
      q.includes(b.name.split('.').pop().trim().toLowerCase())
    );
    if (matched) {
      return `${matched.name} has scored ${matched.runs} runs off ${matched.ballsFaced} balls.`;
    }
  }

  return INSUFFICIENT_DATA_MESSAGE;
};

/**
 * Answer a fan's question about a match using ONLY verified backend statistics
 * derived from MongoDB.
 */
const askMatchQuestion = async (matchId, question, options = {}) => {
  const match = await Match.findById(matchId).lean();
  if (!match) {
    const error = new Error(`Match not found: ${matchId}`);
    error.statusCode = 404;
    throw error;
  }

  const balls = await Ball.find({ matchId }).sort({ seq: 1 }).lean();
  const facts = buildMatchFacts(match, balls);

  const geminiResult = await callGemini({
    systemInstruction: ASK_MATCH_SYSTEM_PROMPT,
    prompt: `Verified Match Facts:\n${JSON.stringify(facts)}\n\nUser Question: ${question}`,
    temperature: 0,
    maxOutputTokens: 150,
    ...(options.geminiOptions || {}),
  });

  if (geminiResult.ok) {
    return {
      answer: geminiResult.text,
      source: 'gemini',
      facts,
    };
  }

  return {
    answer: buildDeterministicAnswer(question, facts),
    source: 'deterministic_fallback',
    facts,
  };
};

module.exports = {
  ASK_MATCH_SYSTEM_PROMPT,
  INSUFFICIENT_DATA_MESSAGE,
  buildMatchFacts,
  buildDeterministicAnswer,
  askMatchQuestion,
};
