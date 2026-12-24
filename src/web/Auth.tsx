import { useEffect, useState, type FormEvent } from 'react';
import { api } from './api';

export function Auth({ onDone }: { onDone: () => void }) {
  const [status, setStatus] = useState<{ hasUsers: boolean; inviteEnabled: boolean } | null>(null);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [invite, setInvite] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/auth/status').then((s) => { setStatus(s); if (!s.hasUsers) setMode('register'); }).catch((e) => setError(e.message));
  }, []);

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    setBusy(true); setError('');
    try {
      await api(`/auth/${mode}`, { body: { email, password, invite, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } });
      onDone();
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };

  const first = status && !status.hasUsers;
  return (
    <main className="center">
      <form className="auth" onSubmit={submit}>
        <h1>SugarLog</h1>
        <p className="muted">{first ? '처음이네요. 사용할 계정을 만들어 주세요.' : mode === 'login' ? '로그인' : '초대 코드로 가입'}</p>
        <label>이메일<input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>비밀번호{mode === 'register' && ' (8자 이상)'}
          <input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={mode === 'register' ? 8 : 1} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {mode === 'register' && !first && (
          <label>초대 코드<input value={invite} onChange={(e) => setInvite(e.target.value)} required /></label>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary" disabled={busy}>{mode === 'login' ? '로그인' : '계정 만들기'}</button>
        {status?.hasUsers && status.inviteEnabled && (
          <button type="button" className="link" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
            {mode === 'login' ? '초대 코드가 있어요' : '이미 계정이 있어요'}
          </button>
        )}
      </form>
    </main>
  );
}
