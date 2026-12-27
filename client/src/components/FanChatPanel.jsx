import { useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, AlertCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { sendChatMessageApi } from '../services/api';
import { useAuth } from '../context/AuthContext';

export const FanChatPanel = ({ matchId, messages }) => {
  const { isAuthenticated } = useAuth();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSend = async (e) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;

    setError('');
    setSending(true);
    try {
      await sendChatMessageApi(matchId, trimmed);
      setText('');
    } catch (err) {
      const status = err.response?.status;
      const msg = err.response?.data?.message || 'Failed to send message.';
      if (status === 429) {
        setError(`Rate limit reached: ${msg}`);
      } else if (status === 422) {
        setError(`Moderated: ${msg}`);
      } else if (status === 503) {
        setError('Moderation is temporarily unavailable. Please try again in a moment.');
      } else {
        setError(msg);
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex h-[460px] flex-col rounded-2xl border border-white/10 bg-[#0a1024] p-5">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-5 w-5 text-emerald-400" />
          <h2 className="text-base font-bold text-white">Live Fan Chat</h2>
        </div>
        <span className="text-[11px] text-slate-400">AI Moderated</span>
      </div>

      <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
        {messages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center text-sm text-slate-500">
            No messages yet. Say hello to fellow fans!
          </div>
        ) : (
          messages.map((msg, idx) => (
            <div
              key={msg.id || `${msg.userId}-${idx}`}
              className="rounded-xl border border-white/5 bg-white/5 px-3 py-2"
            >
              <div className="flex items-center justify-between gap-2 mb-0.5">
                <span className="text-xs font-semibold text-emerald-400">
                  {msg.username || 'Fan'}
                </span>
                {msg.createdAt && (
                  <span className="text-[10px] text-slate-500">
                    {new Date(msg.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                )}
              </div>
              <p className="text-sm text-slate-200 break-words">{msg.text}</p>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      <div className="mt-3 pt-3 border-t border-white/10">
        {error && (
          <div
            role="alert"
            className="mb-2 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {!isAuthenticated ? (
          <div className="text-center text-xs text-slate-400">
            <Link to="/login" className="font-semibold text-emerald-400 hover:underline">
              Log in
            </Link>{' '}
            to join the live chat.
          </div>
        ) : (
          <form onSubmit={handleSend} className="flex items-center gap-2">
            <label htmlFor="fan-chat-input" className="sr-only">
              Chat message
            </label>
            <input
              id="fan-chat-input"
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={500}
              placeholder="Write a message..."
              className="flex-1 rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              aria-label="Send chat message"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
