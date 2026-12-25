import { useState } from 'react';
import { Sparkles, Send, AlertCircle, Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { askMatchApi } from '../services/api';
import { useAuth } from '../context/AuthContext';

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'How many wickets have fallen?',
  'What is the current run rate?',
  'What happened in the last over?',
  'Which bowler has taken the most wickets?',
];

export const AskMatchPanel = ({ matchId }) => {
  const { isAuthenticated } = useAuth();
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleAsk = async (qText) => {
    const trimmed = (qText ?? question).trim();
    if (!trimmed) return;

    setQuestion(trimmed);
    setError('');
    setAnswer('');
    setLoading(true);

    try {
      const data = await askMatchApi(matchId, trimmed);
      setAnswer(data.answer || 'No answer returned.');
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to get an answer right now.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    handleAsk(question);
  };

  return (
    <div className="rounded-2xl border border-white/10 bg-[#0a1024] p-5">
      <div className="flex items-center gap-2 mb-3">
        <Sparkles className="h-5 w-5 text-emerald-400" />
        <h2 className="text-base font-bold text-white">Ask the Match</h2>
      </div>
      <p className="text-xs text-slate-400 mb-4">
        AI answers strictly grounded in verified match statistics from MongoDB.
      </p>

      {!isAuthenticated ? (
        <div className="rounded-xl border border-white/10 bg-black/25 p-4 text-center">
          <p className="text-sm text-slate-300 mb-3">Log in to ask live match questions.</p>
          <Link
            to="/login"
            className="inline-block rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition"
          >
            Log in
          </Link>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 mb-4">
            {SUGGESTED_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={loading}
                onClick={() => handleAsk(q)}
                className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-slate-300 transition hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-300 disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <label htmlFor="ask-match-input" className="sr-only">
              Ask a question about the match
            </label>
            <input
              id="ask-match-input"
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={300}
              placeholder="Ask about scores, wickets, run rate..."
              className="flex-1 rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
            <button
              type="submit"
              disabled={loading || !question.trim()}
              aria-label="Ask match question"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </form>

          {error && (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {answer && (
            <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400 mb-1">
                Answer
              </p>
              <p className="text-sm text-white leading-relaxed">{answer}</p>
            </div>
          )}
        </>
      )}
    </div>
  );
};
