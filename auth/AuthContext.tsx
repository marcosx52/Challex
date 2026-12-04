import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const TOKEN_KEY = 'challex.session.token';
import { Platform } from 'react-native';
import { apiBaseUrl as API_BASE_URL } from '@/constants/apiBase';
import { apiBaseUrl } from '@/constants/apiBase';

let webSessionToken: string | null = null;

function webSessionStorage() {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

async function readToken() {
  if (Platform.OS !== 'web') return SecureStore.getItemAsync(TOKEN_KEY);
  try {
    return webSessionStorage()?.getItem(TOKEN_KEY) ?? webSessionToken;
  } catch {
    return webSessionToken;
  }
}

async function storeToken(token: string) {
  if (Platform.OS === 'web') {
    webSessionToken = token;
    try { webSessionStorage()?.setItem(TOKEN_KEY, token); } catch { /* Keep the session in memory for this tab. */ }
    return;
  }
  await SecureStore.setItemAsync(TOKEN_KEY, token);
}

async function removeToken() {
  if (Platform.OS === 'web') {
    webSessionToken = null;
    try { webSessionStorage()?.removeItem(TOKEN_KEY); } catch { /* The token is already cleared in memory. */ }
    return;
  }
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}

export type AuthUser = {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
};

type AuthResponse = { token: string; user: AuthUser; error?: string };
type AuthRequestInit = { method?: string; headers?: Record<string, string>; body?: BodyInit | null; signal?: AbortSignal };

type AuthContextValue = {
  user: AuthUser | null;
  restoring: boolean;
  busy: boolean;
  sessionError: string | null;
  register: (data: { displayName: string; email: string; password: string; adultConfirmed: boolean }) => Promise<void>;
  login: (data: { email: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
  apiFetch: (path: string, init?: AuthRequestInit) => Promise<Response>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [busy, setBusy] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    async function restoreSession() {
      try {
        const token = await readToken();
        if (!token) return;
        const response = await fetch(`${API_BASE_URL}/api/auth/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (response.status === 401) {
          await removeToken();
          return;
        }
        if (!response.ok) throw new Error('No pudimos conectar con CHALLEX.');
        const result = await response.json() as { user: AuthUser };
        if (mounted) setUser(result.user);
      } catch {
        if (mounted) setSessionError('No pudimos verificar tu sesión. Revisá que la API local esté activa.');
      } finally {
        if (mounted) setRestoring(false);
      }
    }
    void restoreSession();
    return () => { mounted = false; };
  }, []);

  const authenticate = useCallback(async (path: string, body: Record<string, string | boolean>) => {
    setBusy(true);
    setSessionError(null);
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await response.json() as AuthResponse;
      if (!response.ok) throw new Error(result.error || 'No se pudo completar el ingreso.');
      await storeToken(result.token);
      setUser(result.user);
    } finally {
      setBusy(false);
    }
  }, []);

  const register = useCallback((data: { displayName: string; email: string; password: string; adultConfirmed: boolean }) =>
    authenticate('register', data), [authenticate]);

  const login = useCallback((data: { email: string; password: string }) =>
    authenticate('login', data), [authenticate]);

  const logout = useCallback(async () => {
    setBusy(true);
    try {
      const token = await readToken();
      if (token) {
        await fetch(`${API_BASE_URL}/api/auth/logout`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      }
    } finally {
      try {
        await removeToken();
      } finally {
        setUser(null);
        setBusy(false);
      }
    }
  }, []);

  const apiFetch = useCallback(async (path: string, init: AuthRequestInit = {}) => {
    const token = await readToken();
    if (!token) throw new Error('Iniciá sesión para continuar.');
    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${token}` },
    });
    if (response.status === 401) {
      await removeToken();
      setUser(null);
    }
    return response;
  }, []);

  const value = useMemo(() => ({ user, restoring, busy, sessionError, register, login, logout, apiFetch }),
    [user, restoring, busy, sessionError, register, login, logout, apiFetch]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
