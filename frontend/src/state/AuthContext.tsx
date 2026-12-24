import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../services/api';
import LoginPage from '../pages/LoginPage';
import { LogoMark } from '../components/Logo';

type Status = 'checking' | 'authed' | 'anon' | 'offline';
interface Ctx {
  username: string | null;
  logout: () => Promise<void>;
}
const AuthCtx = createContext<Ctx | null>(null);
export const useAuth = () => {
  const c = useContext(AuthCtx);
  if (!c) throw new Error('useAuth must be used inside <AuthProvider>');
  return c;
};

/** Shows the login page until the operator is signed in; only then is the app (and its robot socket) mounted. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('checking');
  const [username, setUsername] = useState<string | null>(null);
  const [configured, setConfigured] = useState(true);

  const check = useCallback(async () => {
    try {
      const me = await api.me();
      setConfigured(me.configured);
      setUsername(me.username);
      setStatus(me.authenticated ? 'authed' : 'anon');
    } catch {
      // Backend unreachable: keep an already signed-in operator in place (the app shows its own offline banner).
      setStatus((s) => (s === 'authed' ? s : 'offline'));
    }
  }, []);

  useEffect(() => {
    check();
    const t = window.setInterval(check, 60_000); // notice an expired session even if the operator is idle
    const onUnauth = () => setStatus('anon');
    window.addEventListener('stx-unauthorized', onUnauth);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('stx-unauthorized', onUnauth);
    };
  }, [check]);

  const logout = useCallback(async () => {
    await api.stop().catch(() => {}); // never leave the robot moving when someone signs out
    await api.logout().catch(() => {});
    setUsername(null);
    setStatus('anon');
  }, []);

  const value = useMemo(() => ({ username, logout }), [username, logout]);

  if (status === 'authed') return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
  if (status === 'checking')
    return (
      <div className="flex h-[100dvh] items-center justify-center"><LogoMark size={56} /></div>
    );
  return (
    <LoginPage
      configured={configured}
      offline={status === 'offline'}
      onRetry={check}
      onLoggedIn={(u) => { setUsername(u); setStatus('authed'); }}
    />
  );
}
