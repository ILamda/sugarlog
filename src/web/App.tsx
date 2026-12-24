import { useCallback, useEffect, useState } from 'react';
import type { Settings } from '../shared/types';
import { api, ApiError } from './api';
import { Auth } from './Auth';
import { Home } from './Home';
import { Timeline } from './Timeline';
import { SettingsPage } from './SettingsPage';
import { Trends } from './Trends';

export interface Me { email: string; timezone: string; settings: Settings }
type Tab = 'home' | 'trends' | 'log' | 'settings';

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>('home');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try { setMe(await api<Me>('/me')); setError(''); }
    catch (e) {
      if (e instanceof ApiError && e.status === 401) setMe(null);
      else setError((e as Error).message);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (error) return <main className="center"><p className="muted">{error}</p><button className="btn" onClick={load}>다시 시도</button></main>;
  if (me === undefined) return <main className="center"><p className="muted">불러오는 중</p></main>;
  if (me === null) return <Auth onDone={load} />;

  return (
    <div className="app">
      <main className="page">
        {tab === 'home' && <Home me={me} goSettings={() => setTab('settings')} />}
        {tab === 'trends' && <Trends me={me} />}
        {tab === 'log' && <Timeline me={me} />}
        {tab === 'settings' && <SettingsPage me={me} reload={load} onLogout={() => setMe(null)} />}
      </main>
      <nav className="tabs" aria-label="화면 이동">
        {([['home', '홈'], ['trends', '변화'], ['log', '기록'], ['settings', '설정']] as [Tab, string][]).map(([k, label]) => (
          <button key={k} className={tab === k ? 'on' : ''} aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)}>{label}</button>
        ))}
      </nav>
    </div>
  );
}
