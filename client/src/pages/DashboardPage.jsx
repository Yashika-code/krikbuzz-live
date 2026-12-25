import { useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { fetchMatches, fetchMatchBalls, fetchLeaderboard } from '../services/api';
import { useMatchSocket } from '../hooks/useMatchSocket';
import { LiveScoreboard } from '../components/LiveScoreboard';
import { CommentaryFeed } from '../components/CommentaryFeed';
import { PredictionsPanel } from '../components/PredictionsPanel';
import { LeaderboardPanel } from '../components/LeaderboardPanel';
import { FanChatPanel } from '../components/FanChatPanel';
import { AskMatchPanel } from '../components/AskMatchPanel';

const DEMO_MATCH_ID = 'demo';

const TABS = [
  { id: 'match', label: 'Match' },
  { id: 'predictions', label: 'Predictions' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'chat', label: 'Fan Chat' },
  { id: 'ask', label: 'Ask the Match' },
];

export const DashboardPage = () => {
  const [match, setMatch] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [initialLeaderboard, setInitialLeaderboard] = useState([]);
  const [lbError, setLbError] = useState('');
  const [activeTab, setActiveTab] = useState('match');

  const {
    status,
    balls,
    lastSeq,
    leaderboard: liveLeaderboard,
    chatMessages,
    seedInitialBalls,
  } = useMatchSocket(DEMO_MATCH_ID);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [{ matches }, { balls: initialBalls }, lbData] = await Promise.all([
          fetchMatches(),
          fetchMatchBalls(DEMO_MATCH_ID, 0),
          fetchLeaderboard(DEMO_MATCH_ID).catch(() => {
            if (active) setLbError('Could not load leaderboard.');
            return { leaderboard: [] };
          }),
        ]);
        if (!active) return;
        const demo = matches.find((m) => (m._id || m.id) === DEMO_MATCH_ID) || matches[0];
        setMatch(demo || null);
        seedInitialBalls(initialBalls || []);
        setInitialLeaderboard(lbData.leaderboard || []);
      } catch (err) {
        if (active) {
          setError(err.response?.data?.message || 'Unable to load match dashboard.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    load();
    return () => {
      active = false;
    };
  }, [seedInitialBalls]);

  const leaderboard = liveLeaderboard !== null ? liveLeaderboard : initialLeaderboard;

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-12 text-center text-slate-400">
        Loading match dashboard...
      </div>
    );
  }

  return (
    <main className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <LiveScoreboard match={match} balls={balls} wsStatus={status} lastSeq={lastSeq} />

      {/* Mobile tab switcher */}
      <div
        role="tablist"
        aria-label="Dashboard sections"
        className="flex gap-1.5 overflow-x-auto rounded-xl border border-white/10 bg-[#0a1024] p-1.5 lg:hidden"
      >
        {TABS.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              activeTab === tab.id
                ? 'bg-emerald-500 text-slate-950'
                : 'text-slate-300 hover:bg-white/5 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Responsive layout: single active tab on mobile, full grid on desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className={`space-y-6 lg:col-span-2 ${activeTab === 'match' || activeTab === 'ask' ? 'block' : 'hidden lg:block'}`}>
          <div className={activeTab === 'match' ? 'block' : 'hidden lg:block'}>
            <CommentaryFeed balls={balls} />
          </div>
          <div className={activeTab === 'ask' ? 'block' : 'hidden lg:block'}>
            <AskMatchPanel matchId={DEMO_MATCH_ID} />
          </div>
        </div>

        <div className={`space-y-6 ${activeTab === 'predictions' || activeTab === 'leaderboard' || activeTab === 'chat' ? 'block' : 'hidden lg:block'}`}>
          <div className={activeTab === 'predictions' ? 'block' : 'hidden lg:block'}>
            <PredictionsPanel matchId={DEMO_MATCH_ID} balls={balls} />
          </div>
          <div className={activeTab === 'leaderboard' ? 'block' : 'hidden lg:block'}>
            <LeaderboardPanel leaderboard={leaderboard} loading={false} error={lbError} />
          </div>
          <div className={activeTab === 'chat' ? 'block' : 'hidden lg:block'}>
            <FanChatPanel matchId={DEMO_MATCH_ID} messages={chatMessages} />
          </div>
        </div>
      </div>
    </main>
  );
};
