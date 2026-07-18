import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../store/auth.js';
import { money } from '../lib/format.js';

export default function Leaderboard() {
  const me = useAuth((s) => s.user);
  const [board, setBoard] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    const load = () => api.leaderboard.get().then(setBoard).catch((e) => setError(e.message));
    load();
    // Standings move with the market, so refresh while the page is open.
    const id = setInterval(load, 15_000);
    return () => clearInterval(id);
  }, []);

  if (error) {
    return (
      <Shell>
        <p className="border border-down/40 bg-down/10 px-4 py-3 text-sm text-down">{error}</p>
      </Shell>
    );
  }

  if (!board) {
    return (
      <Shell>
        <p className="text-sm text-muted">
          <span className="mr-2 inline-block h-1.5 w-1.5 animate-pulse2 rounded-full bg-ember align-middle" />
          Working out the standings…
        </p>
      </Shell>
    );
  }

  return (
    <Shell>
      <p className="mb-6 max-w-xl text-sm leading-relaxed text-muted">
        Everyone starts with {money(board.startingBalance)} USDT. Rankings are by total portfolio
        value at current market prices, so they move with the market.
      </p>

      {board.me && (
        <div className="panel mb-6 flex flex-wrap items-baseline justify-between gap-4 border-l-2 border-l-ember px-4 py-3">
          <span>
            <span className="eyebrow block">Your standing</span>
            <span className="num text-lg font-semibold">#{board.me.rank}</span>
          </span>
          <span className="text-right">
            <span className="eyebrow block">Portfolio</span>
            <span className="num text-lg font-semibold">{money(board.me.portfolioValue)}</span>
          </span>
          <span className="text-right">
            <span className="eyebrow block">Profit &amp; loss</span>
            <span className={`num text-lg font-semibold ${pnlClass(board.me.pnl)}`}>
              {Number(board.me.pnl) >= 0 ? '+' : ''}
              {money(board.me.pnl)}
            </span>
          </span>
        </div>
      )}

      <div className="panel overflow-x-auto">
        <table className="w-full min-w-[520px] text-left">
          <thead>
            <tr className="border-b border-line">
              {['Rank', 'Trader', 'Portfolio', 'Profit & loss', 'Return', 'Trades'].map((h) => (
                <th key={h} scope="col" className="eyebrow px-4 py-2.5 font-normal">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {board.top.map((row) => {
              const isMe = row.userId === me?.id;
              return (
                <tr
                  key={row.userId}
                  className={`border-b border-line/50 last:border-b-0 ${isMe ? 'bg-ember-wash' : ''}`}
                  style={isMe ? { backgroundColor: 'rgba(255,138,61,0.08)' } : undefined}
                >
                  <td className="num px-4 py-2.5 text-sm text-muted">{row.rank}</td>
                  <td className="px-4 py-2.5 text-sm font-semibold">
                    {row.displayName}
                    {isMe && <span className="ml-2 text-2xs font-normal text-ember">you</span>}
                  </td>
                  <td className="num px-4 py-2.5 text-sm">{money(row.portfolioValue)}</td>
                  <td className={`num px-4 py-2.5 text-sm ${pnlClass(row.pnl)}`}>
                    {Number(row.pnl) >= 0 ? '+' : ''}
                    {money(row.pnl)}
                  </td>
                  <td className={`num px-4 py-2.5 text-sm ${pnlClass(row.pnl)}`}>
                    {Number(row.pnlPercent) >= 0 ? '+' : ''}
                    {row.pnlPercent}%
                  </td>
                  <td className="num px-4 py-2.5 text-sm text-muted">{row.trades}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}

const pnlClass = (v) => (Number(v) > 0 ? 'text-up' : Number(v) < 0 ? 'text-down' : 'text-muted');

const Shell = ({ children }) => (
  <main className="mx-auto max-w-4xl px-4 py-10">
    <h1 className="mb-1 text-2xl font-bold tracking-tight">Leaderboard</h1>
    {children}
  </main>
);
