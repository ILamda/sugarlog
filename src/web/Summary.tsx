import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_SCOPES, SCOPE_LABEL, SHARE_SCOPES, type ShareRow, type ShareScope, type SummaryData } from '../shared/types';
import { api } from './api';
import { longDate } from './charts';
import { TrendCards } from './TrendCards';

const fmtDay = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`; };

/** 의료진이 보는 화면 (인쇄용 겸용) */
export function SummaryView({ data }: { data: SummaryData }) {
  const t = data.trends;
  const shown = SHARE_SCOPES.filter((k) => data.scopes[k]).map((k) => SCOPE_LABEL[k]);
  return (
    <div className="summary">
      <header className="summary-head">
        <h1>건강 기록 요약</h1>
        <p className="muted small">{longDate(t.from)} ~ {longDate(t.to)} · {fmtDay(data.generatedAt)} 작성</p>
        <p className="muted small">포함: {shown.join(' · ') || '없음'}. 본인이 직접 적은 기록이며, 적지 않은 날은 비어 있어요.</p>
      </header>
      {data.prescriptions.length > 0 && (
        <section className="card">
          <h2>처방</h2>
          <ul className="plain-list">
            {data.prescriptions.map((r) => <li key={r.name}><span className="grow">{r.name}</span><span className="muted small">{r.plan}</span></li>)}
          </ul>
        </section>
      )}
      <TrendCards t={t} show={data.scopes} />
    </div>
  );
}

export function SharedView({ token }: { token: string }) {
  const [data, setData] = useState<SummaryData | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api<SummaryData>(`/shared/${token}`).then(setData).catch((e) => setError(e.message)); }, [token]);
  if (error) return <main className="center"><p className="muted">{error}</p></main>;
  if (!data) return <main className="center"><p className="muted">불러오는 중</p></main>;
  return (
    <main className="page wide">
      <SummaryView data={data} />
      <p className="muted small no-print">SugarLog · 보기 전용</p>
    </main>
  );
}

export function SharePanel({ onClose }: { onClose: () => void }) {
  const [scopes, setScopes] = useState<Record<ShareScope, boolean>>({ ...DEFAULT_SCOPES });
  const [days, setDays] = useState(28);
  const [ttl, setTtl] = useState(7);
  const [preview, setPreview] = useState<SummaryData | null>(null);
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [url, setUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const loadShares = useCallback(() => api<{ shares: ShareRow[] }>('/shares').then((r) => setShares(r.shares)).catch(() => {}), []);
  useEffect(() => { loadShares(); }, [loadShares]);
  useEffect(() => {
    let live = true;
    api<SummaryData>('/summary', { body: { days, scopes } }).then((d) => live && setPreview(d)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [days, scopes]);

  const make = async () => {
    try { const r = await api<{ url: string }>('/shares', { body: { days, scopes, expiresInDays: ttl } }); setUrl(r.url); setCopied(false); loadShares(); }
    catch (e) { setError((e as Error).message); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setCopied(false); } };
  const revoke = async (id: string) => { await api(`/shares/${id}`, { method: 'DELETE' }).catch(() => {}); loadShares(); };

  return (
    <>
      <div className="no-print">
        <button className="link" onClick={onClose}>‹ 변화로 돌아가기</button>
        <h1 className="date">진료용 요약</h1>
        {error && <p className="error" role="alert">{error}</p>}

        <section className="card">
          <h2>보여줄 항목</h2>
          <div className="chips">
            {SHARE_SCOPES.map((k) => (
              <button key={k} className={`chip ${scopes[k] ? 'on' : ''}`} aria-pressed={scopes[k]} onClick={() => setScopes({ ...scopes, [k]: !scopes[k] })}>{scopes[k] ? '✓ ' : ''}{SCOPE_LABEL[k]}</button>
            ))}
          </div>
          <p className="muted small">기분과 생리주기는 처음엔 꺼져 있어요. 직접 쓴 문장(메모)은 어떤 경우에도 들어가지 않아요.</p>
          <div className="field"><span>기간</span>
            <div className="chips">{([[14, '2주'], [28, '4주'], [90, '3달']] as const).map(([d, l]) => <button key={d} className={`chip ${days === d ? 'on' : ''}`} onClick={() => setDays(d)}>{l}</button>)}</div>
          </div>
        </section>

        <section className="card">
          <h2>내보내기</h2>
          <button className="btn primary" onClick={() => window.print()}>인쇄 · PDF로 저장</button>
          <p className="muted small">인쇄 창에서 ‘PDF로 저장’을 고르면 파일로 남아요.</p>
          <div className="field"><span>링크 기한</span>
            <div className="chips">{([[1, '하루'], [7, '일주일'], [30, '한 달']] as const).map(([d, l]) => <button key={d} className={`chip ${ttl === d ? 'on' : ''}`} onClick={() => setTtl(d)}>{l}</button>)}</div>
          </div>
          <button className="btn" onClick={make}>보기 전용 링크 만들기</button>
          {url && (
            <div className="linkbox">
              <input readOnly value={url} aria-label="공유 링크" onFocus={(e) => e.target.select()} />
              <button className="btn" onClick={copy}>{copied ? '복사됨' : '복사'}</button>
            </div>
          )}
          {url && <p className="muted small">이 주소는 지금만 보여요. 주소를 아는 사람은 기한까지 로그인 없이 볼 수 있어요.</p>}
          {shares.length > 0 && (
            <>
              <h2 className="sub">살아 있는 링크</h2>
              <ul className="plain-list">
                {shares.map((s) => (
                  <li key={s.id}>
                    <span className="grow">{fmtDay(s.expires_at)}까지<br /><span className="muted small">{SHARE_SCOPES.filter((k) => s.scopes[k]).map((k) => SCOPE_LABEL[k]).join(' · ')}</span></span>
                    <button className="link" onClick={() => revoke(s.id)}>끊기</button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
        <h2 className="sub">미리보기</h2>
      </div>
      {preview ? <SummaryView data={preview} /> : <p className="muted">불러오는 중</p>}
    </>
  );
}
