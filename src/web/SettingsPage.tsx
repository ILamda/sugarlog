import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { SLOT_ORDER, type Rx } from '../shared/types';
import { api } from './api';
import type { Me } from './App';
import { ymd } from './format';

const WD = ['일', '월', '화', '수', '목', '금', '토'];
type Draft = Omit<Rx, 'id' | 'aliases'> & { id?: string; aliases: string };

const blank = (kind: 'pill' | 'injection'): Draft => ({
  name: '', aliases: '', kind, start_date: ymd(new Date()), total_units: null,
  unit_name: kind === 'pill' ? '봉지' : '펜', daily_plan: kind === 'pill' ? { 아침: 1, 저녁: 1 } : {},
  weekly_day: kind === 'injection' ? new Date().getDay() : null, dose_mg: null, active: true,
});

function RxForm({ draft, onDone, onCancel }: { draft: Draft; onDone: () => void; onCancel: () => void }) {
  const [d, setD] = useState(draft);
  const [error, setError] = useState('');
  const up = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const numv = (v: string) => (v === '' ? null : Number(v));

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    try {
      await api(d.id ? `/prescriptions/${d.id}` : '/prescriptions', { method: d.id ? 'PUT' : 'POST', body: d });
      onDone();
    } catch (e) { setError((e as Error).message); }
  };
  const remove = async () => {
    try { await api(`/prescriptions/${d.id}`, { method: 'DELETE' }); onDone(); } catch (e) { setError((e as Error).message); }
  };

  return (
    <form className="rxform" onSubmit={submit}>
      <label className="field"><span>이름</span><input required value={d.name} placeholder={d.kind === 'pill' ? '예: 당뇨약' : '예: 마운자로'} onChange={(e) => up({ name: e.target.value })} /></label>
      <label className="field"><span>다르게 부르는 말 (쉼표로 구분)</span><input value={d.aliases} placeholder={d.kind === 'pill' ? '예: 내과약, 봉지약' : '예: 주사'} onChange={(e) => up({ aliases: e.target.value })} /></label>
      {d.kind === 'pill' ? (
        <>
          <div className="field"><span>하루 기준 (참고용, 0이면 그때는 없음)</span>
            <div className="plan">
              {SLOT_ORDER.map((s) => (
                <label key={s}>{s}
                  <input inputMode="decimal" value={d.daily_plan[s] ?? ''} placeholder="0"
                    onChange={(e) => up({ daily_plan: { ...d.daily_plan, [s]: Number(e.target.value) || 0 } })} />
                </label>
              ))}
            </div>
          </div>
          <div className="row2">
            <label className="field"><span>받은 총 수량 (선택)</span><input inputMode="decimal" value={d.total_units ?? ''} placeholder="예: 90" onChange={(e) => up({ total_units: numv(e.target.value) })} /></label>
            <label className="field"><span>세는 단위</span><input value={d.unit_name} onChange={(e) => up({ unit_name: e.target.value })} /></label>
          </div>
        </>
      ) : (
        <div className="row2">
          <label className="field"><span>맞는 요일</span>
            <select value={d.weekly_day ?? ''} onChange={(e) => up({ weekly_day: numv(e.target.value) })}>
              <option value="">정해지지 않음</option>
              {WD.map((w, i) => <option key={i} value={i}>{w}요일</option>)}
            </select>
          </label>
          <label className="field"><span>현재 용량 (mg)</span><input inputMode="decimal" value={d.dose_mg ?? ''} placeholder="예: 5" onChange={(e) => up({ dose_mg: numv(e.target.value) })} /></label>
        </div>
      )}
      <label className="field"><span>시작한 날</span><input type="date" value={d.start_date ?? ''} onChange={(e) => up({ start_date: e.target.value || null })} /></label>
      {d.id && <label className="toggle"><input type="checkbox" checked={d.active} onChange={(e) => up({ active: e.target.checked })} />지금 쓰는 처방</label>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="sheet-actions">
        {d.id && <button type="button" className="btn danger" onClick={remove}>삭제</button>}
        <span className="grow" />
        <button type="button" className="btn" onClick={onCancel}>취소</button>
        <button className="btn primary">저장</button>
      </div>
    </form>
  );
}

export function SettingsPage({ me, reload, onLogout }: { me: Me; reload: () => void; onLogout: () => void }) {
  const [rxs, setRxs] = useState<Rx[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [slots, setSlots] = useState(me.settings.slots);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  const load = useCallback(() => api<{ prescriptions: Rx[] }>('/prescriptions').then((r) => setRxs(r.prescriptions)).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  const patch = async (body: unknown, msg: string) => {
    try { await api('/settings', { method: 'PATCH', body }); setSaved(msg); reload(); setTimeout(() => setSaved(''), 2500); }
    catch (e) { setError((e as Error).message); }
  };
  const logout = async () => { await api('/auth/logout', { method: 'POST' }).catch(() => {}); onLogout(); };

  const summary = (r: Rx) => r.kind === 'pill'
    ? SLOT_ORDER.filter((s) => r.daily_plan[s] > 0).map((s) => `${s} ${r.daily_plan[s]}`).join(' · ') || '하루 기준 없음'
    : `${r.weekly_day != null ? `매주 ${WD[r.weekly_day]}요일` : '요일 미정'}${r.dose_mg ? ` · ${r.dose_mg}mg` : ''}`;

  return (
    <>
      <h1 className="date">설정</h1>
      {error && <p className="error" role="alert">{error}</p>}

      <section>
        <h2>처방</h2>
        {rxs === null && <p className="muted">불러오는 중</p>}
        {rxs?.length === 0 && !draft && <p className="muted">등록된 처방이 없어요. 등록하면 홈에 오늘 챙길 약이 나타나요.</p>}
        <ul className="rxlist">
          {rxs?.map((r) => draft?.id === r.id ? null : (
            <li key={r.id} className={r.active ? '' : 'inactive'}>
              <button className="row" onClick={() => setDraft({ ...r, aliases: r.aliases.join(', ') })}>
                <span className="grow">{r.name}{!r.active && ' (끝남)'}<br /><span className="muted small">{summary(r)}</span></span>
                <span className="muted small">수정</span>
              </button>
            </li>
          ))}
        </ul>
        {draft
          ? <RxForm key={draft.id ?? draft.kind} draft={draft} onDone={() => { setDraft(null); load(); }} onCancel={() => setDraft(null)} />
          : <div className="chips"><button className="chip" onClick={() => setDraft(blank('pill'))}>먹는 약 추가</button><button className="chip" onClick={() => setDraft(blank('injection'))}>주사 추가</button></div>}
      </section>

      <section>
        <h2>시간대 기본 시각</h2>
        <p className="muted small">“어제 아침에 먹었어”처럼 시각 없이 적었을 때 쓰는 시각이에요.</p>
        <div className="plan times">
          {SLOT_ORDER.map((s) => (
            <label key={s}>{s}<input type="time" value={slots[s] ?? ''} onChange={(e) => setSlots({ ...slots, [s]: e.target.value })} /></label>
          ))}
        </div>
        <button className="btn" onClick={() => patch({ slots }, '시각을 저장했어요.')}>시각 저장</button>
      </section>

      <section>
        <h2>오늘 목록에 함께 보일 것</h2>
        {(['weight', 'glucose'] as const).map((k) => (
          <label key={k} className="toggle">
            <input type="checkbox" checked={me.settings.checklist[k]} onChange={(e) => patch({ checklist: { [k]: e.target.checked } }, '저장했어요.')} />
            {k === 'weight' ? '체중' : '혈당'}
          </label>
        ))}
      </section>
      {saved && <p className="muted small" role="status">{saved}</p>}

      <section>
        <h2>내 데이터</h2>
        <p className="muted small">모든 기록을 파일로 받을 수 있어요.</p>
        <div className="chips">
          <a className="chip" href="/api/export" download>전체 받기 (JSON)</a>
          <a className="chip" href="/api/export?format=csv" download>기록만 받기 (CSV)</a>
        </div>
      </section>

      <section>
        <h2>계정</h2>
        <p className="muted small">{me.email} · {me.timezone}</p>
        <button className="btn" onClick={logout}>로그아웃</button>
      </section>
    </>
  );
}
