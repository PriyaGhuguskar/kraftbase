import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth.js';
import { useMarket } from '../store/market.js';
import { price as fmtPrice, percent, baseOf } from '../lib/format.js';

/**
 * Sign in and register share this component — the fields differ by one input
 * and the copy, so two near-identical files would only drift apart over time.
 */
export default function AuthPage({ mode }) {
  const isRegister = mode === 'register';
  const navigate = useNavigate();
  const login = useAuth((s) => s.login);
  const register = useAuth((s) => s.register);
  const reauthenticate = useMarket((s) => s.reauthenticate);
  const tickers = useMarket((s) => s.tickers);

  const [form, setForm] = useState({ email: '', password: '', displayName: '' });
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [busy, setBusy] = useState(false);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    setError(null);
    setFieldErrors({});
    setBusy(true);

    try {
      if (isRegister) await register(form);
      else await login({ email: form.email, password: form.password });

      // Reconnect the socket so it carries the new token and receives this
      // user's private order/trade events.
      reauthenticate();
      navigate('/', { replace: true });
    } catch (err) {
      if (err.details?.length) {
        setFieldErrors(Object.fromEntries(err.details.map((d) => [d.field, d.message])));
      }
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const marketRows = Object.values(tickers).slice(0, 6);

  return (
    <main className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      {/* Left: the market itself, live, before you've even signed in. It's the
          most honest possible argument for what this product does. */}
      <aside className="relative hidden flex-col overflow-hidden border-r border-line bg-surface p-10 lg:flex">
        <Wordmark />

        <div className="my-auto max-w-md py-10">
          <p className="text-3xl font-bold leading-[1.15] tracking-tight">
            Trade the real market.
            <br />
            <span className="text-muted">Risk none of the money.</span>
          </p>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted">
            Live prices and order books stream straight from Binance. Your balance is simulated, so
            every position is real practice and no real loss.
          </p>

          <p className="eyebrow mb-3 mt-10">Live right now</p>
          <div className="border border-line bg-ink">
            {marketRows.length === 0 ? (
              <p className="px-4 py-6 text-xs text-muted">
                <span className="mr-2 inline-block h-1.5 w-1.5 animate-pulse2 rounded-full bg-ember align-middle" />
                Connecting to the market feed…
              </p>
            ) : (
              marketRows.map((t) => {
                const change = Number(t.priceChangePercent);
                return (
                  <div
                    key={t.symbol}
                    className="flex items-baseline justify-between border-b border-line/60 px-4 py-2 last:border-b-0"
                  >
                    <span className="text-xs font-semibold">{baseOf(t.symbol)}</span>
                    <span className="flex items-baseline gap-3">
                      <span className="num text-xs">{fmtPrice(t.lastPrice)}</span>
                      <span
                        className={`num w-16 text-right text-2xs ${
                          change > 0 ? 'text-up' : change < 0 ? 'text-down' : 'text-muted'
                        }`}
                      >
                        {percent(change)}
                      </span>
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </aside>

      <div className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="lg:hidden">
            <Wordmark />
          </div>

          <h1 className="mt-8 text-2xl font-bold tracking-tight lg:mt-0">
            {isRegister ? 'Open your account' : 'Sign in'}
          </h1>
          <p className="mt-1.5 text-sm text-muted">
            {isRegister
              ? 'You start with 100,000 USDT in simulated funds.'
              : 'Pick up where you left off.'}
          </p>

          <form onSubmit={submit} className="mt-8 flex flex-col gap-4" noValidate>
            {isRegister && (
              <Input
                label="Display name"
                value={form.displayName}
                onChange={set('displayName')}
                error={fieldErrors.displayName}
                autoComplete="nickname"
                placeholder="How you'll appear on the leaderboard"
              />
            )}

            <Input
              label="Email"
              type="email"
              value={form.email}
              onChange={set('email')}
              error={fieldErrors.email}
              autoComplete="email"
              placeholder="you@example.com"
            />

            <Input
              label="Password"
              type="password"
              value={form.password}
              onChange={set('password')}
              error={fieldErrors.password}
              autoComplete={isRegister ? 'new-password' : 'current-password'}
              placeholder={isRegister ? 'At least 10 characters' : ''}
              hint={isRegister ? 'At least 10 characters, with a letter and a number.' : undefined}
            />

            {error && (
              <p role="alert" className="border border-down/40 bg-down/10 px-3 py-2 text-xs text-down">
                {error}
              </p>
            )}

            <button type="submit" disabled={busy} className="btn btn-primary mt-1">
              {busy ? 'One moment…' : isRegister ? 'Create account' : 'Sign in'}
            </button>
          </form>

          <p className="mt-6 text-xs text-muted">
            {isRegister ? 'Already have an account? ' : "Don't have an account? "}
            <Link
              to={isRegister ? '/login' : '/register'}
              className="text-ember underline underline-offset-4 hover:text-ember/80"
            >
              {isRegister ? 'Sign in' : 'Create one'}
            </Link>
          </p>

          {!isRegister && (
            <div className="mt-8 border border-line bg-surface p-3">
              <p className="eyebrow mb-1.5">Try it without signing up</p>
              <p className="num text-2xs leading-relaxed text-muted">
                demo@bitshift.app
                <br />
                demotrader2024
              </p>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

function Input({ label, error, hint, ...props }) {
  return (
    <label className="block">
      <span className="eyebrow mb-1.5 block">{label}</span>
      <input
        {...props}
        aria-invalid={Boolean(error)}
        className={`field ${error ? 'border-down' : ''}`}
      />
      {error ? (
        <span className="mt-1 block text-2xs text-down">{error}</span>
      ) : (
        hint && <span className="mt-1 block text-2xs text-muted">{hint}</span>
      )}
    </label>
  );
}

function Wordmark() {
  return (
    <span className="flex items-center gap-2.5">
      {/* Two offset bars: a candlestick, and the "shift" in the name. */}
      <span className="flex h-6 items-end gap-[3px]" aria-hidden="true">
        <span className="block h-4 w-[3px] bg-ember" />
        <span className="block h-6 w-[3px] bg-up" />
        <span className="block h-3 w-[3px] bg-down" />
      </span>
      <span className="text-lg font-extrabold tracking-tight">
        bitshift
      </span>
    </span>
  );
}

export { Wordmark };
