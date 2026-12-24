import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { SLOT_ORDER, TYPE_LABEL, type LexRow, type Rx } from '../shared/types';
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

async function currentSub(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
  const reg = await navigator.serviceWorker.getRegistration('/sw.js');
  return (await reg?.pushManager.getSubscription()) ?? null;
}

function Notifications({ me, patch }: { me: Me; patch: (body: unknown, msg: string) => void }) {
  const [st, setSt] = useState<{ configured: boolean; publicKey: string | null; devices: number } | null>(null);
  const [on, setOn] = useState(false);
  const [msg, setMsg] = useState('');
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  const refresh = useCallback(async () => {
    setSt(await api('/push/status'));
    setOn(!!(await currentSub()));
  }, []);
  useEffect(() => { refresh().catch((e) => setMsg(e.message)); }, [refresh]);

  const enable = async () => {
    setMsg('');
    try {
      if (!st?.publicKey) throw new Error('서버에 알림 키가 아직 설정되지 않았어요.');
      if ((await Notification.requestPermission()) !== 'granted') throw new Error('브라우저에서 알림이 꺼져 있어요. 브라우저 설정에서 허용해 주세요.');
      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: st.publicKey });
      await api('/push/subscribe', { body: { endpoint: sub.endpoint } });
      await refresh();
    } catch (e) { setMsg((e as Error).message); }
  };
  const disable = async () => {
    const sub = await currentSub();
    if (sub) { await api('/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe(); }
    await refresh();
  };
  const test = async () => {
    try { await api('/push/test', { method: 'POST' }); setMsg('시험 알림을 보냈어요. 잠시 뒤 도착해요.'); }
    catch (e) { setMsg((e as Error).message); }
  };

  return (
    <section>
      <h2>알림</h2>
      <p className="muted small">평소엔 오지 않아요. 기준 시각이 지났는데 기록이 없을 때만 한 번 와요.</p>
      {!supported && <p className="muted small">이 브라우저는 알림을 받을 수 없어요. 아이폰·아이패드는 먼저 ‘홈 화면에 추가’한 뒤 그 앱에서 켜 주세요.</p>}
      {supported && st && !st.configured && <p className="muted small">서버에 알림 키가 아직 설정되지 않았어요. (설치 안내의 ‘알림 켜기’ 참고)</p>}
      {supported && st?.configured && (
        <div className="chips">
          {on ? <button className="chip on" onClick={disable}>이 기기 알림 끄기</button> : <button className="chip" onClick={enable}>이 기기에서 알림 받기</button>}
          {on && <button className="chip" onClick={test}>시험 알림 보내기</button>}
        </div>
      )}
      {st && st.devices > 0 && <p className="muted small">알림 받는 기기 {st.devices}대</p>}
      <div>
        <label className="field"><span>기준 시각에서 얼마 뒤에 알릴지</span>
          <select value={me.settings.notify.graceMin} onChange={(e) => patch({ notify: { graceMin: Number(e.target.value) } }, '저장했어요.')}>
            <option value={30}>30분 뒤</option><option value={60}>1시간 뒤</option><option value={120}>2시간 뒤</option><option value={180}>3시간 뒤</option>
          </select>
        </label>
        <label className="field"><span>보내지 않는 시간 (시작 ~ 끝)</span>
          <span className="quiet">
            <input type="time" aria-label="조용한 시간 시작" defaultValue={me.settings.notify.quietStart} onBlur={(e) => e.target.value && patch({ notify: { quietStart: e.target.value } }, '저장했어요.')} />
            <input type="time" aria-label="조용한 시간 끝" defaultValue={me.settings.notify.quietEnd} onBlur={(e) => e.target.value && patch({ notify: { quietEnd: e.target.value } }, '저장했어요.')} />
          </span>
        </label>
      </div>
      {msg && <p className="muted small" role="status">{msg}</p>}
    </section>
  );
}

function Lexicon() {
  const [items, setItems] = useState<LexRow[] | null>(null);
  const load = useCallback(() => api<{ items: LexRow[] }>('/lexicon').then((r) => setItems(r.items)).catch(() => setItems([])), []);
  useEffect(() => { load(); }, [load]);
  const remove = async (id: string) => { await api(`/lexicon/${id}`, { method: 'DELETE' }).catch(() => {}); load(); };
  const meaning = (l: LexRow) => l.kind === 'pattern' ? TYPE_LABEL[l.item] ?? l.item
    : l.kind === 'mood' ? `기분 ${(l.base_value ?? 0) > 0 ? '좋음' : '나쁨'}` : l.item;
  return (
    <section>
      <h2>기억한 표현</h2>
      <p className="muted small">종류를 고쳐 주거나 AI가 분류한 표현이에요. 잘못 기억한 것은 지우면 돼요. #은 숫자 자리예요.</p>
      {items?.length === 0 && <p className="muted small">아직 없어요.</p>}
      <ul className="rxlist">
        {items?.map((l) => (
          <li key={l.id}>
            <span className="grow lex">“{l.phrase}” → {meaning(l)}{l.source === 'ai' && <span className="muted small"> · AI</span>}</span>
            <button className="link small" onClick={() => remove(l.id)}>지우기</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SettingsPage({ me, reload, onLogout }: { me: Me; reload: () => void; onLogout: () => void }) {
  const [rxs, setRxs] = useState<Rx[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [slots, setSlots] = useState(me.settings.slots);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [target, setTarget] = useState({ lo: String(me.settings.glucoseTarget.lo), hi: String(me.settings.glucoseTarget.hi) });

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
      <section>
        <h2>변화 탭</h2>
        <p className="muted small">혈당 그래프에 띠로 표시할 공복 목표 범위예요. 담당 선생님이 알려 준 범위가 있으면 그걸 넣어 주세요.</p>
        <div className="row2">
          <label className="field"><span>낮은 쪽 (mg/dL)</span><input inputMode="numeric" value={target.lo} onChange={(e) => setTarget({ ...target, lo: e.target.value })} /></label>
          <label className="field"><span>높은 쪽 (mg/dL)</span><input inputMode="numeric" value={target.hi} onChange={(e) => setTarget({ ...target, hi: e.target.value })} /></label>
        </div>
        <button className="btn" onClick={() => {
          const lo = +target.lo, hi = +target.hi;
          if (!(lo >= 40 && hi <= 400 && lo < hi)) { setError('목표 범위를 확인해 주세요 (40~400, 낮은 쪽 < 높은 쪽).'); return; }
          setError(''); patch({ glucoseTarget: { lo, hi } }, '목표 범위를 저장했어요.');
        }}>범위 저장</button>
        <label className="toggle">
          <input type="checkbox" checked={me.settings.features.period} onChange={(e) => patch({ features: { period: e.target.checked } }, '저장했어요.')} />
          생리주기 보기
        </label>
      </section>
      {saved && <p className="muted small" role="status">{saved}</p>}

      <Notifications me={me} patch={patch} />
      <Lexicon />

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
