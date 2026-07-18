/**
 * Thin fetch wrapper around the API envelope.
 *
 * The access token lives in memory only — never localStorage, so an XSS can't
 * read it. Durability comes from the httpOnly refresh cookie: on a hard reload
 * we have no token, call /auth/refresh, and get a new one.
 */

let accessToken = null;
let onUnauthorized = () => {};

export const setAccessToken = (t) => {
  accessToken = t;
};
export const getAccessToken = () => accessToken;
export const setUnauthorizedHandler = (fn) => {
  onUnauthorized = fn;
};

export class ApiError extends Error {
  constructor(message, { code, status, details } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

// Endpoints where a 401 is the answer, not a session problem.
const AUTH_PATHS = new Set(['/auth/login', '/auth/register', '/auth/refresh']);

let refreshing = null;

async function refreshAccessToken() {
  // Collapse concurrent 401s into one refresh, otherwise a dashboard that
  // fires six requests on mount would rotate the token six times and all but
  // one would be invalidated.
  refreshing ??= fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' })
    .then(async (res) => {
      if (!res.ok) throw new ApiError('Session expired', { status: res.status });
      const body = await res.json();
      accessToken = body.data.accessToken;
      return body.data;
    })
    .finally(() => {
      refreshing = null;
    });

  return refreshing;
}

async function request(path, { method = 'GET', body, retry = true } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'include',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  // A 401 from the auth endpoints themselves means bad credentials, not an
  // expired session — refreshing would be pointless and would replace the
  // server's "Incorrect email or password" with a misleading session message.
  if (res.status === 401 && retry && !AUTH_PATHS.has(path)) {
    try {
      await refreshAccessToken();
      return request(path, { method, body, retry: false });
    } catch {
      onUnauthorized();
      throw new ApiError('Please sign in again', { status: 401 });
    }
  }

  const payload = await res.json().catch(() => null);

  if (!res.ok || !payload?.success) {
    throw new ApiError(payload?.error?.message ?? 'Something went wrong', {
      code: payload?.error?.code,
      status: res.status,
      details: payload?.error?.details,
    });
  }

  return payload;
}

const get = (p) => request(p).then((r) => r.data);
const getFull = (p) => request(p);
const post = (p, body) => request(p, { method: 'POST', body }).then((r) => r.data);
const del = (p) => request(p, { method: 'DELETE' }).then((r) => r.data);

export const api = {
  auth: {
    register: (body) => post('/auth/register', body),
    login: (body) => post('/auth/login', body),
    logout: () => post('/auth/logout'),
    refresh: refreshAccessToken,
    me: () => get('/auth/me'),
  },
  market: {
    markets: () => get('/market/markets'),
    tickers: () => get('/market/tickers'),
    depth: (symbol) => get(`/market/depth/${symbol}`),
    klines: (symbol, interval = '1m', limit = 200) =>
      get(`/market/klines/${symbol}?interval=${interval}&limit=${limit}`),
  },
  wallet: {
    get: () => get('/wallet'),
  },
  orders: {
    place: (body) => post('/orders', body),
    list: (qs = '') => getFull(`/orders${qs}`),
    open: () => get('/orders/open'),
    cancel: (id) => del(`/orders/${id}`),
  },
  trades: {
    list: (qs = '') => getFull(`/trades${qs}`),
    stats: () => get('/trades/stats'),
  },
  leaderboard: {
    get: () => get('/leaderboard'),
  },
};
