import { useState } from 'react';
import { Eye, EyeOff, Lock, LogIn, TriangleAlert, User } from 'lucide-react';
import { Logo } from '../components/Logo';
import { api, ApiError } from '../services/api';

export default function LoginPage({ configured, offline, onRetry, onLoggedIn }: { configured: boolean; offline: boolean; onRetry: () => void; onLoggedIn: (username: string) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.login(username.trim(), password);
      setPassword('');
      onLoggedIn(r.username);
    } catch (er) {
      setError((er as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] items-center justify-center px-4 py-8 safe-top safe-bottom">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center"><Logo /></div>
        <form onSubmit={submit} className="relative border border-line bg-panel p-5" aria-label="Operator sign in">
          <span className="pointer-events-none absolute -left-px -top-px h-2.5 w-2.5 border-l-2 border-t-2 border-accent" />
          <h1 className="mb-1 font-display text-xl font-bold uppercase tracking-[0.16em]">Operator sign in</h1>
          <p className="mb-4 text-[13px] text-mute">Authorised personnel only. Robot control requires sign in.</p>

          {offline && (
            <div className="mb-3 flex items-start gap-2 border border-bad/60 bg-bad/10 px-3 py-2 text-[13px] text-bad">
              <TriangleAlert size={16} className="mt-0.5 shrink-0" />
              <span>Cannot reach the STRUCTURE X backend. Make sure it is running and this device can reach it. <button type="button" className="underline" onClick={onRetry}>Retry</button></span>
            </div>
          )}
          {!offline && !configured && (
            <div className="mb-3 border border-warn/60 bg-warn/10 px-3 py-2 text-[13px] text-warn">
              Login is not set up yet. On the computer running the backend, run <span className="num font-medium">npm run set-password</span>, then sign in here.
            </div>
          )}

          <label className="mb-3 block">
            <span className="label mb-1 block">Username</span>
            <span className="relative block">
              <User size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mute" />
              <input className="input !pl-9" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
            </span>
          </label>
          <label className="mb-4 block">
            <span className="label mb-1 block">Password</span>
            <span className="relative block">
              <Lock size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mute" />
              <input className="input !pl-9 !pr-11" type={show ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
              <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-0 top-0 flex h-full w-11 items-center justify-center text-mute hover:text-fg">
                {show ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </span>
          </label>

          {error && <p role="alert" className="mb-3 border border-bad/60 bg-bad/10 px-3 py-2 text-[13px] text-bad">{error}</p>}

          <button className="btn btn-accent w-full !min-h-[48px]" disabled={busy || offline || !username || !password}>
            <LogIn size={16} /> {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <p className="mt-4 text-center text-[11px] text-mute">STRUCTURE X · Advanced Disaster Inspection System</p>
      </div>
    </div>
  );
}
