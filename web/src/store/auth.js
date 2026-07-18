import { create } from 'zustand';
import { api, setAccessToken, setUnauthorizedHandler } from '../lib/api.js';

export const useAuth = create((set) => ({
  user: null,
  // Starts true: on first paint we don't yet know if the refresh cookie is
  // valid, and flashing the login page at a signed-in user is jarring.
  loading: true,

  async bootstrap() {
    try {
      const data = await api.auth.refresh();
      setAccessToken(data.accessToken);
      set({ user: data.user, loading: false });
    } catch {
      set({ user: null, loading: false });
    }
  },

  async login(credentials) {
    const data = await api.auth.login(credentials);
    setAccessToken(data.accessToken);
    set({ user: data.user });
    return data.user;
  },

  async register(details) {
    const data = await api.auth.register(details);
    setAccessToken(data.accessToken);
    set({ user: data.user });
    return data.user;
  },

  async logout() {
    await api.auth.logout().catch(() => {});
    setAccessToken(null);
    set({ user: null });
  },
}));

// If a refresh ever fails mid-session, drop straight back to signed-out state.
setUnauthorizedHandler(() => {
  setAccessToken(null);
  useAuth.setState({ user: null });
});
