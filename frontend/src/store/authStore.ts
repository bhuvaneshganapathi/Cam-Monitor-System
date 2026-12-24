import { create } from 'zustand';
import type { AuthUser } from '../types/domain';

const STORAGE_KEY = 'fwm_auth_session';

interface AuthState {
  user: AuthUser | null;
  accessToken: string | null;
  refreshToken: string | null;
  setSession: (payload: { user: AuthUser; accessToken: string; refreshToken: string }) => void;
  updateTokens: (accessToken: string, refreshToken: string) => void;
  clearSession: () => void;
}

function loadInitial(): Pick<AuthState, 'user' | 'accessToken' | 'refreshToken'> {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return { user: null, accessToken: null, refreshToken: null };
    const parsed = JSON.parse(raw);
    return {
      user: parsed.user ?? null,
      accessToken: parsed.accessToken ?? null,
      refreshToken: parsed.refreshToken ?? null,
    };
  } catch {
    return { user: null, accessToken: null, refreshToken: null };
  }
}

const initial = loadInitial();

export const useAuthStore = create<AuthState>((set) => ({
  ...initial,
  setSession: ({ user, accessToken, refreshToken }) => {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ user, accessToken, refreshToken }));
    set({ user, accessToken, refreshToken });
  },
  updateTokens: (accessToken, refreshToken) => {
    set((state) => {
      const next = { user: state.user, accessToken, refreshToken };
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  },
  clearSession: () => {
    sessionStorage.removeItem(STORAGE_KEY);
    set({ user: null, accessToken: null, refreshToken: null });
  },
}));
