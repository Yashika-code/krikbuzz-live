import { Mic } from 'lucide-react';

export const CommentaryFeed = ({ balls }) => {
  const reversed = [...(balls || [])].reverse();

  return (
    <div className="rounded-2xl border border-white/10 bg-[#0a1024] p-5">
      <div className="flex items-center gap-2 mb-4">
        <Mic className="h-5 w-5 text-emerald-400" />
        <h2 className="text-base font-bold text-white">Ball-by-Ball Commentary</h2>
      </div>

      {reversed.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500">
          Commentary will appear here as deliveries are bowled.
        </p>
      ) : (
        <ul className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
          {reversed.slice(0, 30).map((ball) => (
            <li
              key={ball.seq}
              className="flex items-start gap-3 rounded-xl border border-white/5 bg-white/[0.03] p-3"
            >
              <span className="mt-0.5 min-w-[3.2rem] rounded-md bg-white/10 px-2 py-1 text-center text-xs font-bold text-emerald-300 tabular-nums">
                {ball.over}.{ball.ball}
              </span>
              <div className="flex-1 min-w-0">
                <p className="text-sm text-slate-200 leading-snug">{ball.commentary}</p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {ball.bowler} to {ball.batsman}
                  {ball.isWicket && (
                    <span className="ml-2 font-semibold text-red-400">WICKET</span>
                  )}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
