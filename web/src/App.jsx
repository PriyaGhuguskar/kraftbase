import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './store/auth.js';
import { useMarket } from './store/market.js';
import AppShell from './components/AppShell.jsx';
import Toasts from './components/Toasts.jsx';
import AuthPage from './pages/AuthPage.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Leaderboard from './pages/Leaderboard.jsx';

export default function App() {
  const bootstrap = useAuth((s) => s.bootstrap);
  const loading = useAuth((s) => s.loading);
  const user = useAuth((s) => s.user);
  const connect = useMarket((s) => s.connect);

  useEffect(() => {
    // Try to restore the session from the refresh cookie first, then open the
    // socket — so it carries a token and receives account events immediately.
    bootstrap().finally(connect);
  }, [bootstrap, connect]);

  if (loading) return <Splash />;

  return (
    <>
      <Routes>
        <Route path="/login" element={<Guest><AuthPage mode="login" /></Guest>} />
        <Route path="/register" element={<Guest><AuthPage mode="register" /></Guest>} />
        <Route
          path="/"
          element={
            <Protected>
              <AppShell>
                <Dashboard />
              </AppShell>
            </Protected>
          }
        />
        <Route
          path="/leaderboard"
          element={
            <Protected>
              <AppShell>
                <Leaderboard />
              </AppShell>
            </Protected>
          }
        />
        <Route path="*" element={<Navigate to={user ? '/' : '/login'} replace />} />
      </Routes>

      {user && <Toasts />}
    </>
  );
}

function Protected({ children }) {
  const user = useAuth((s) => s.user);
  const location = useLocation();
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  return children;
}

function Guest({ children }) {
  const user = useAuth((s) => s.user);
  if (user) return <Navigate to="/" replace />;
  return children;
}

function Splash() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <span className="flex h-8 items-end gap-1" aria-label="Loading">
        <span className="block h-5 w-1 animate-pulse2 bg-ember" />
        <span className="block h-8 w-1 animate-pulse2 bg-up [animation-delay:150ms]" />
        <span className="block h-3 w-1 animate-pulse2 bg-down [animation-delay:300ms]" />
      </span>
    </div>
  );
}
