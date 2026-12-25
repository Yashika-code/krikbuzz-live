import { Radio, Wifi, WifiOff, Loader2 } from 'lucide-react';
import { useMemo } from 'react';

const formatOvers = (legalBalls) => {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
};

const getBallBadgeStyle = (ball) => {
  if (ball.isWicket) return 'bg-red-500/20 text-red-300 border-red-500/40';
  if (ball.extraType === 'wide' || ball.extraType === 'noball') {
    return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  }
  if (ball.runs === 6) return 'bg-emerald-500/25 text-emerald-300 border-emerald-400/50';
  if (ball.runs === 4) return 'bg-sky-500/20 text-sky-300 border-sky-400/40';
  if (ball.runs === 0) return 'bg-slate-800 text-slate-400 border-slate-700';
  return 'bg-white/10 text-white border-white/15';
};

const getBallLabel = (ball) => {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return 'Wd';
  if (ball.extraType === 'noball') return ball.runs > 0 ? `${ball.runs}nb` : 'Nb';
  return String(ball.runs);
};

export const LiveScoreboard = ({ match, balls, wsStatus, lastSeq }) => {
  const derived = useMemo(() => {
    if (!balls || balls.length === 0) {
      return {
        innings: 1,
        battingTeam: match?.teamA || 'Team A',
        bowlingTeam: match?.teamB || 'Team B',
        totalRuns: 0,
        totalWickets: 0,
        legalBalls: 0,
        overs: '0.0',
        runRate: '0.00',
        currentBatsman: '—',
        currentBowler: '—',
        recentBalls: [],
      };
    }

    const latest = balls[balls.length - 1];
    const currentInnings = latest.innings || 1;
    const inningsBalls = balls.filter((b) => b.innings === currentInnings);

    let totalRuns = 0;
    let totalWickets = 0;
    let legalBalls = 0;
    for (const b of inningsBalls) {
      totalRuns += b.totalRuns || 0;
      if (b.isWicket) totalWickets += 1;
      if (b.isLegal) legalBalls += 1;
    }

    const runRate = legalBalls > 0 ? (totalRuns / (legalBalls / 6)).toFixed(2) : '0.00';

    return {
      innings: currentInnings,
      battingTeam: currentInnings === 1 ? match?.teamA || 'Team A' : match?.teamB || 'Team B',
      bowlingTeam: currentInnings === 1 ? match?.teamB || 'Team B' : match?.teamA || 'Team A',
      totalRuns,
      totalWickets,
      legalBalls,
      overs: formatOvers(legalBalls),
      runRate,
      currentBatsman: latest.batsman || '—',
      currentBowler: latest.bowler || '—',
      recentBalls: inningsBalls.slice(-12),
    };
  }, [balls, match]);

  const statusConfig = {
    connected: {
      label: 'Live Feed Connected',
      icon: Wifi,
      cls: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
    },
    connecting: {
      label: 'Connecting...',
      icon: Loader2,
      cls: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
    },
    disconnected: {
      label: 'Reconnecting...',
      icon: WifiOff,
      cls: 'text-red-300 bg-red-500/10 border-red-500/30',
    },
  };
  const conn = statusConfig[wsStatus] || statusConfig.connecting;
  const ConnIcon = conn.icon;

  return (
    <section
      aria-label="Live Scoreboard"
      className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#0d1530] via-[#0a1024] to-[#070b1a] p-5 sm:p-7 shadow-2xl"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-2.5">
          {match?.status !== 'completed' && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/15 border border-red-500/40 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider text-red-400">
              <Radio className="h-3.5 w-3.5 animate-pulse" />
              Live
            </span>
          )}
          <span className="text-xs sm:text-sm font-medium text-slate-400">
            {match?.venue || 'Krikbuzz Stadium'} • Innings {derived.innings}
          </span>
        </div>

        <div className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${conn.cls}`}>
          <ConnIcon className={`h-3.5 w-3.5 ${wsStatus === 'connecting' ? 'animate-spin' : ''}`} />
          <span>{conn.label}</span>
          <span className="ml-1 text-[11px] opacity-70">seq #{lastSeq}</span>
        </div>
      </div>

      <h1 className="text-lg sm:text-xl font-bold text-white mb-4">
        {match?.title || 'Loading match...'}
      </h1>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-center">
        <div className="md:col-span-2">
          <p className="text-xs uppercase tracking-wider text-emerald-400 font-semibold mb-1">
            {derived.battingTeam} batting
          </p>
          <div className="flex items-baseline gap-3">
            <span className="text-5xl sm:text-6xl font-extrabold tracking-tight text-white tabular-nums">
              {derived.totalRuns}/{derived.totalWickets}
            </span>
            <span className="text-xl sm:text-2xl font-semibold text-slate-400 tabular-nums">
              ({derived.overs} ov)
            </span>
          </div>
          <p className="mt-2 text-sm text-slate-400">
            CRR: <span className="font-semibold text-white">{derived.runRate}</span>
            <span className="mx-2 text-slate-600">|</span>
            Bowling: <span className="font-semibold text-slate-200">{derived.bowlingTeam}</span>
          </p>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-1 gap-3 rounded-xl border border-white/10 bg-black/25 p-4">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-slate-400">On Strike</p>
            <p className="text-sm font-semibold text-white truncate">{derived.currentBatsman}</p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wider text-slate-400">Bowler</p>
            <p className="text-sm font-semibold text-emerald-300 truncate">{derived.currentBowler}</p>
          </div>
        </div>
      </div>

      {/* Recent balls strip */}
      <div className="mt-6 pt-5 border-t border-white/10">
        <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
          Recent Deliveries
        </p>
        {derived.recentBalls.length === 0 ? (
          <p className="text-sm text-slate-500">Waiting for first delivery...</p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {derived.recentBalls.map((ball) => (
              <span
                key={ball.seq}
                title={`Over ${ball.over}.${ball.ball}: ${ball.commentary}`}
                className={`inline-flex h-9 min-w-[2.25rem] items-center justify-center rounded-lg border px-2 text-xs font-bold tabular-nums transition-transform hover:scale-105 ${getBallBadgeStyle(ball)}`}
              >
                {getBallLabel(ball)}
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
