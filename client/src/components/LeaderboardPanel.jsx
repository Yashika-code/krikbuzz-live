import { Trophy, Medal } from 'lucide-react';

export const LeaderboardPanel = ({ leaderboard, loading, error }) => {
  return (
    <div className="rounded-2xl border border-white/10 bg-[#0a1024] p-5">
      <div className="flex items-center gap-2 mb-4">
        <Trophy className="h-5 w-5 text-emerald-400" />
        <h2 className="text-base font-bold text-white">Live Leaderboard</h2>
      </div>

      {loading ? (
        <div className="py-8 text-center text-sm text-slate-400">Loading leaderboard...</div>
      ) : error ? (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
          {error}
        </div>
      ) : !leaderboard || leaderboard.length === 0 ? (
        <div className="py-8 text-center text-sm text-slate-400">
          No scored predictions yet. Submit a prediction to appear on the board!
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 text-xs uppercase tracking-wider text-slate-400">
                <th className="py-2.5 pr-3">Rank</th>
                <th className="py-2.5 px-3">Fan</th>
                <th className="py-2.5 px-3 text-right">Exact</th>
                <th className="py-2.5 pl-3 text-right">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {leaderboard.map((entry) => (
                <tr key={entry.userId} className="hover:bg-white/5 transition-colors">
                  <td className="py-3 pr-3 font-semibold text-white">
                    <span className="inline-flex items-center gap-1.5">
                      {entry.rank <= 3 && (
                        <Medal
                          className={`h-4 w-4 ${
                            entry.rank === 1
                              ? 'text-amber-400'
                              : entry.rank === 2
                              ? 'text-slate-300'
                              : 'text-orange-400'
                          }`}
                        />
                      )}
                      #{entry.rank}
                    </span>
                  </td>
                  <td className="py-3 px-3 text-slate-200 font-medium">{entry.name}</td>
                  <td className="py-3 px-3 text-right text-slate-400 tabular-nums">
                    {entry.exactHits ?? 0}
                  </td>
                  <td className="py-3 pl-3 text-right font-bold text-emerald-400 tabular-nums">
                    {entry.totalPoints}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
