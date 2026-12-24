import { useEffect, useState } from 'react';
import type { TrendsData } from '../shared/types';
import { api } from './api';
import type { Me } from './App';
import { SharePanel } from './Summary';
import { TrendCards } from './TrendCards';

const RANGES: [string, string][] = [['7', '1주'], ['30', '1달'], ['90', '3달'], ['all', '전체']];

export function Trends({ me }: { me: Me }) {
  const [range, setRange] = useState('30');
  const [data, setData] = useState<TrendsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    let live = true;
    setLoading(true);
    api<TrendsData>(`/trends?days=${range}`)
      .then((d) => { if (live) { setData(d); setError(''); } })
      .catch((e) => live && setError(e.message))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [range, me.settings]);

  if (sharing) return <SharePanel onClose={() => setSharing(false)} />;

  return (
    <>
      <h1 className="date">변화</h1>
      <div className="chips filters" role="group" aria-label="기간">
        {RANGES.map(([k, label]) => <button key={k} className={`chip ${range === k ? 'on' : ''}`} aria-pressed={range === k} onClick={() => setRange(k)}>{label}</button>)}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!data && !error && <p className="muted">불러오는 중</p>}
      {data && (
        <div className="cards" style={{ opacity: loading ? 0.6 : 1 }}>
          <TrendCards t={data} />
          <section className="card">
            <h2>진료 때 보여주기</h2>
            <p className="muted small">보여줄 항목을 고른 요약을 만들어요. 인쇄하거나 PDF로 저장할 수 있고, 기한이 있는 보기 전용 링크도 만들 수 있어요.</p>
            <button className="btn" onClick={() => setSharing(true)}>진료용 요약 만들기</button>
          </section>
        </div>
      )}
    </>
  );
}
