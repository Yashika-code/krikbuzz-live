const formatOvers = (legalBalls) => {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInOver = legalBalls % 6;
  return `${completedOvers}.${ballsInOver}`;
};

const calculateRunRate = (totalRuns, legalBalls) => {
  if (legalBalls <= 0) return 0;
  return Number((totalRuns / (legalBalls / 6)).toFixed(2));
};

const calculateInningsStats = (balls = []) => {
  let totalRuns = 0;
  let totalWickets = 0;
  let legalBalls = 0;

  for (const b of balls) {
    totalRuns += b.totalRuns || 0;
    if (b.isWicket) totalWickets += 1;
    if (b.isLegal) legalBalls += 1;
  }

  return {
    totalRuns,
    totalWickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(totalRuns, legalBalls),
  };
};

const calculateScoreboard = (balls = [], match = null) => {
  const innings1Balls = balls.filter((b) => b.innings === 1);
  const innings2Balls = balls.filter((b) => b.innings === 2);

  const innings1 = calculateInningsStats(innings1Balls);
  const innings2 = calculateInningsStats(innings2Balls);

  const currentInnings = innings2Balls.length > 0 ? 2 : 1;
  const active = currentInnings === 2 ? innings2 : innings1;

  return {
    innings: currentInnings,
    battingTeam:
      match && (currentInnings === 1 ? match.teamA : match.teamB),
    bowlingTeam:
      match && (currentInnings === 1 ? match.teamB : match.teamA),
    totalRuns: active.totalRuns,
    totalWickets: active.totalWickets,
    legalBalls: active.legalBalls,
    overs: active.overs,
    runRate: active.runRate,
    lastSeq: balls.length > 0 ? balls[balls.length - 1].seq : 0,
    inningsSummary: {
      1: innings1,
      2: innings2,
    },
  };
};

module.exports = {
  formatOvers,
  calculateRunRate,
  calculateInningsStats,
  calculateScoreboard,
};
