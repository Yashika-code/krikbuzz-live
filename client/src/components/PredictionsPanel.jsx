import { useMemo, useState } from 'react';
import { Target, Lock, CheckCircle2, AlertCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { submitPredictionApi } from '../services/api';
import { useAuth } from '../context/AuthContext';

const BUCKETS = ['0-5', '6-10', '11+'];

export const PredictionsPanel = ({ matchId, balls }) => {
  const { isAuthenticated } = useAuth();
  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [submittedPredictions, setSubmittedPredictions] = useState([]);

  const { nextInnings, nextOver, isLockedOver } = useMemo(() => {
    if (!balls || balls.length === 0) {
      return { nextInnings: 1, nextOver: 0, isLockedOver: false };
    }
    const latest = balls[balls.length - 1];
    const currentInnings = latest.innings || 1;
    const currentOver = latest.over ?? 0;
    const targetOver = currentOver + 1;
    const hasStarted = balls.some(
      (b) => (b.innings === currentInnings && b.over >= targetOver) || b.innings > currentInnings
    );
    return {
      nextInnings: currentInnings,
      nextOver: targetOver,
      isLockedOver: hasStarted,
    };
  }, [balls]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);

    try {
      const data = await submitPredictionApi(matchId, {
        innings: nextInnings,
        over: nextOver,
        bucket: selectedBucket,
      });
      setSubmittedPredictions((prev) => [data.prediction, ...prev]);
      setFeedback({
        type: 'success',
        message: `Locked in "${selectedBucket}" for Innings ${nextInnings}, Over ${nextOver}!`,
      });
    } catch (err) {
      const msg =
        err.response?.data?.message || 'Unable to submit prediction. Please try again.';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-2xl border border-white/10 bg-[#0a1024] p-5">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <Target className="h-5 w-5 text-emerald-400" />
          <h2 className="text-base font-bold text-white">Over Predictions</h2>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-white/5 border border-white/10 px-2.5 py-0.5 text-xs text-slate-300">
          {isLockedOver ? (
            <>
              <Lock className="h-3 w-3 text-amber-400" /> Locked
            </>
          ) : (
            `Inn ${nextInnings} • Over ${nextOver}`
          )}
        </span>
      </div>

      <p className="text-xs text-slate-400 mb-4">
        Predict runs in the upcoming over. Exact bucket: <span className="text-emerald-400 font-semibold">10 pts</span> • Adjacent: <span className="text-amber-300 font-semibold">3 pts</span>.
      </p>

      {!isAuthenticated ? (
        <div className="rounded-xl border border-white/10 bg-black/25 p-4 text-center">
          <p className="text-sm text-slate-300 mb-3">Sign in to submit live over predictions.</p>
          <Link
            to="/login"
            className="inline-block rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition"
          >
            Log in to Predict
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <fieldset>
            <legend className="sr-only">Choose runs bucket</legend>
            <div className="grid grid-cols-3 gap-2.5">
              {BUCKETS.map((bucket) => {
                const active = selectedBucket === bucket;
                return (
                  <button
                    key={bucket}
                    type="button"
                    onClick={() => setSelectedBucket(bucket)}
                    className={`rounded-xl border py-3 text-sm font-bold transition ${
                      active
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300 shadow-sm shadow-emerald-500/20'
                        : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {bucket}
                    <span className="block text-[10px] font-normal opacity-75">runs</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <button
            type="submit"
            disabled={submitting || isLockedOver}
            className="w-full rounded-xl bg-emerald-500 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {submitting
              ? 'Submitting...'
              : isLockedOver
              ? 'Over Locked'
              : `Submit "${selectedBucket}" for Over ${nextOver}`}
          </button>

          {feedback && (
            <div
              role="status"
              className={`flex items-start gap-2 rounded-lg border p-3 text-xs ${
                feedback.type === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-red-500/30 bg-red-500/10 text-red-300'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              )}
              <span>{feedback.message}</span>
            </div>
          )}
        </form>
      )}

      {submittedPredictions.length > 0 && (
        <div className="mt-5 pt-4 border-t border-white/10">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
            Your Recent Picks
          </p>
          <ul className="space-y-1.5">
            {submittedPredictions.slice(0, 5).map((p) => (
              <li
                key={p._id || `${p.innings}-${p.over}`}
                className="flex items-center justify-between rounded-lg bg-white/5 px-3 py-2 text-xs"
              >
                <span className="text-slate-300">
                  Inn {p.innings}, Over {p.over}
                </span>
                <span className="font-bold text-emerald-400">{p.bucket} runs</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
