import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth.js';
import { useMarket } from '../store/market.js';
import { Wordmark } from '../pages/AuthPage.jsx';
import TickerTape from './TickerTape.jsx';

const NAV = [
  { to: '/', label: 'Trade', end: true },
  { to: '/leaderboard', label: 'Leaderboard' },
];

export default function AppShell({ children }) {
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);
  const navigate = useNavigate();

  const connected = useMarket((s) => s.connected);
  const feedConnected = useMarket((s) => s.feedConnected);
  const disconnect = useMarket((s) => s.disconnect);

  const signOut = async () => {
    await logout();
    disconnect();
    navigate('/login', { replace: true });
  };

  const live = connected && feedConnected;

  return (
    <div className="flex min-h-screen flex-col">
      <TickerTape />

      <header className="sticky top-0 z-40 flex items-center gap-2 border-b border-line bg-ink/95 px-3 py-2.5 backdrop-blur sm:gap-6 sm:px-4">
        <Link to="/" className="shrink-0">
          <Wordmark />
        </Link>

        <nav className="flex min-w-0 gap-1" aria-label="Main">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `px-3 py-1.5 text-xs font-semibold transition-colors ${
                  isActive ? 'text-ember' : 'text-muted hover:text-text'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-4">
          {/* Connection state is load-bearing on a realtime app: if the prices
              have frozen, the user needs to know it's us and not the market. */}
          <span className="flex items-center gap-1.5" title={live ? 'Streaming live from Binance' : 'Reconnecting…'}>
            <span
              className={`block h-1.5 w-1.5 rounded-full ${live ? 'bg-up' : 'animate-pulse2 bg-ember'}`}
              aria-hidden="true"
            />
            <span className="eyebrow hidden sm:inline">{live ? 'Live' : 'Reconnecting'}</span>
          </span>

          <span className="hidden text-xs text-muted sm:inline">{user?.displayName}</span>

          <button
            type="button"
            onClick={signOut}
            className="btn btn-ghost whitespace-nowrap px-2.5 py-1.5 text-xs sm:px-3"
          >
            Sign out
          </button>
        </div>
      </header>

      <div className="flex-1">{children}</div>
    </div>
  );
}
