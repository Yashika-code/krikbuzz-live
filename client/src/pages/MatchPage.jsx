import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, AlertCircle } from 'lucide-react';
import { fetchMatches, fetchMatchBalls } from '../services/api';
import { useMatchSocket } from '../hooks/useMatchSocket';
import { LiveScoreboard } from '../components/LiveScoreboard';
import { CommentaryFeed } from '../components/CommentaryFeed';

const DEMO_MATCH_ID = 'demo';

export const MatchPage = () => {
  const [match, setMatch] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const { status, balls, lastSeq, seedInitialBalls } = useMatchSocket(DEMO_MATCH_ID);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [{ matches }, { balls: initialBalls }] = await Promise.all([
          fetchMatches(),
          fetchMatchBalls(DEMO_MATCH_ID, 0),
        ]);
        if (!active) return;
        const demo = matches.find((m) => (m._id || m.id) === DEMO_MATCH_ID) || matches[0];
        setMatch(demo || null);
        seedInitialBalls(initialBalls || []);
      } catch (err) {
        if (active) {
          setError(err.response?.data?.message || 'Unable to load live match data from backend.');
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

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-12 text-center text-slate-400">
        Loading live match...
      </div>
    );
  }

  return (
    <main className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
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

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 px-6 py-4">
        <div>
          <h2 className="text-base font-bold text-white">Join the Live Match Dashboard</h2>
          <p className="text-sm text-emerald-200/80">
            Make over predictions, climb the leaderboard, chat with fans, and ask AI about the match.
          </p>
        </div>
        <Link
          to="/dashboard"
          className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
        >
          Open Dashboard
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>

      <CommentaryFeed balls={balls} />
    </main>
  );
};
