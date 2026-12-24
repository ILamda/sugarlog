import { useState } from 'react';
import { eventLabel, SLOT_ORDER, SYMPTOM_CHOICES, TYPE_LABEL, type EventRow } from '../shared/types';
import { api } from './api';
import { toInputValue } from './format';

const GLU_CTX = ['', '공복', '식전', '식후', '식후 1시간', '식후 2시간', '자기 전'];
const RECLASS = ['weight', 'glucose', 'med', 'injection', 'food', 'mood', 'symptom', 'note'];
const FOOD_CTX = ['간식', '음료', '야식', '식사'];

export function EditSheet({ event, onClose, onChanged }: { event: EventRow; onClose: () => void; onChanged: () => void }) {
  const [e, setE] = useState(event);
  const [when, setWhen] = useState(toInputValue(event.occurred_at));
  const [v1, setV1] = useState(event.value_num?.toString() ?? '');
  const [v2, setV2] = useState(event.value_num2?.toString() ?? '');
  const [ctx, setCtx] = useState(event.context ?? '');
  const [slot, setSlot] = useState(event.slot ?? '아침');
  const [status, setStatus] = useState(event.status ?? 'taken');
  const [item, setItem] = useState(event.name ?? '기타');
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); } catch (err) { setError((err as Error).message); }
    setBusy(false);
  };

  const save = () => run(async () => {
    const body: Record<string, unknown> = {};
    if (when !== toInputValue(e.occurred_at)) body.occurred_at = new Date(when).toISOString();
    const num = (s: string) => (s.trim() === '' ? null : Number(s));
    if (['weight', 'glucose', 'blood_pressure', 'injection', 'mood', 'symptom'].includes(e.type) || (e.type === 'med' && status === 'taken')) body.value_num = num(v1);
    if (e.type === 'blood_pressure') body.value_num2 = num(v2);
    if (e.type === 'glucose' || e.type === 'injection') body.context = ctx || null;
    if (e.type === 'med') body.slot = slot;
    if (e.type === 'food') { body.name = item; body.context = ctx || '간식'; body.value_num = num(v1); body.status = status === 'sweet' ? 'sweet' : null; }
    if (e.type === 'appointment') { body.name = item || '병원'; body.context = ctx || null; }
    if (e.type === 'period') { body.status = status; body.context = ctx || null; }
    if (e.type === 'med' || e.type === 'injection') body.status = status;
    if (Object.values(body).some((v) => typeof v === 'number' && isNaN(v))) throw new Error('숫자를 확인해 주세요.');
    if (e.type === 'symptom' && item !== (e.name ?? '기타')) {
      if (remember && item !== '기타') await api('/lexicon/learn', { body: { eventId: e.id, item } });
      else body.name = item;
    }
    await api(`/events/${e.id}`, { method: 'PATCH', body });
    onChanged(); onClose();
  });

  const reclassify = (type: string) => run(async () => {
    const r = await api<{ event: EventRow }>(`/events/${e.id}/reclassify`, { body: { type } });
    setE(r.event);
    setWhen(toInputValue(r.event.occurred_at));
    setV1(r.event.value_num?.toString() ?? ''); setV2(r.event.value_num2?.toString() ?? '');
    setCtx(r.event.context ?? ''); setSlot(r.event.slot ?? '아침'); setStatus(r.event.status ?? 'taken'); setItem(r.event.name ?? '기타');
    onChanged();
  });

  const remove = () => run(async () => { await api(`/events/${e.id}`, { method: 'DELETE' }); onChanged(); onClose(); });

  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="기록 수정" onClick={(ev) => ev.stopPropagation()}>
        <h2>{eventLabel(e)}</h2>
        {e.raw_text && <p className="muted small">입력한 문장: {e.raw_text}</p>}

        {!['appointment', 'period'].includes(e.type) && <div className="field">
          <span>종류</span>
          <div className="chips">
            {RECLASS.map((t) => (
              <button key={t} type="button" className={`chip ${e.type === t ? 'on' : ''}`} disabled={busy || e.type === t} onClick={() => reclassify(t)}>{TYPE_LABEL[t]}</button>
            ))}
          </div>
        </div>}

        <label className="field"><span>언제</span>
          <input type="datetime-local" value={when} onChange={(ev) => setWhen(ev.target.value)} />
        </label>

        {e.type === 'med' && (
          <>
            <label className="field"><span>시간대</span>
              <select value={slot} onChange={(ev) => setSlot(ev.target.value)}>{SLOT_ORDER.map((s) => <option key={s}>{s}</option>)}</select>
            </label>
            <div className="field"><span>상태</span>
              <div className="chips">
                <button type="button" className={`chip ${status === 'taken' ? 'on' : ''}`} onClick={() => setStatus('taken')}>먹음</button>
                <button type="button" className={`chip ${status === 'skipped' ? 'on' : ''}`} onClick={() => setStatus('skipped')}>안 먹음</button>
              </div>
            </div>
            {status === 'taken' && <label className="field"><span>{e.unit ?? '봉지'} 수</span><input inputMode="decimal" value={v1} onChange={(ev) => setV1(ev.target.value)} /></label>}
          </>
        )}
        {e.type === 'mood' && (
          <label className="field"><span>기분 ({Number(v1) > 0 ? '+' : ''}{v1 || 0}) · −5 아주 나쁨 ~ +5 아주 좋음</span>
            <input type="range" min={-5} max={5} step={1} value={v1 || '0'} onChange={(ev) => setV1(ev.target.value)} />
          </label>
        )}
        {e.type === 'symptom' && (
          <>
            <label className="field"><span>어떤 증상</span>
              <select value={item} onChange={(ev) => setItem(ev.target.value)}>
                {[...new Set(['기타', ...SYMPTOM_CHOICES, item])].map((s) => <option key={s}>{s}</option>)}
              </select>
            </label>
            {item !== (e.name ?? '기타') && item !== '기타' && (
              <label className="toggle small"><input type="checkbox" checked={remember} onChange={(ev) => setRemember(ev.target.checked)} />다음부터 이 표현은 ‘{item}’(으)로 기록</label>
            )}
            <label className="field"><span>강도 ({v1 || 0}/5)</span>
              <input type="range" min={0} max={5} step={1} value={v1 || '0'} onChange={(ev) => setV1(ev.target.value)} />
            </label>
          </>
        )}
        {e.type === 'weight' && <label className="field"><span>체중 (kg)</span><input inputMode="decimal" value={v1} onChange={(ev) => setV1(ev.target.value)} /></label>}
        {e.type === 'glucose' && (
          <>
            <label className="field"><span>혈당 (mg/dL)</span><input inputMode="numeric" value={v1} onChange={(ev) => setV1(ev.target.value)} /></label>
            <label className="field"><span>상황</span>
              <select value={ctx} onChange={(ev) => setCtx(ev.target.value)}>{[...new Set([...GLU_CTX, ctx])].map((s) => <option key={s} value={s}>{s || '없음'}</option>)}</select>
            </label>
          </>
        )}
        {e.type === 'blood_pressure' && (
          <div className="row2">
            <label className="field"><span>수축기</span><input inputMode="numeric" value={v1} onChange={(ev) => setV1(ev.target.value)} /></label>
            <label className="field"><span>이완기</span><input inputMode="numeric" value={v2} onChange={(ev) => setV2(ev.target.value)} /></label>
          </div>
        )}
        {e.type === 'injection' && (
          <>
            <label className="field"><span>용량 (mg)</span><input inputMode="decimal" value={v1} onChange={(ev) => setV1(ev.target.value)} /></label>
            <label className="field"><span>부위</span><input value={ctx} placeholder="예: 왼쪽 복부" onChange={(ev) => setCtx(ev.target.value)} /></label>
          </>
        )}

        {e.type === 'food' && (
          <>
            <label className="field"><span>먹은 것</span><input value={item} onChange={(ev) => setItem(ev.target.value)} /></label>
            <div className="field"><span>종류</span>
              <div className="chips">{FOOD_CTX.map((s) => <button key={s} type="button" className={`chip ${ctx === s ? 'on' : ''}`} onClick={() => setCtx(s)}>{s}</button>)}</div>
            </div>
            <label className="field"><span>양{e.unit ? ` (${e.unit})` : ''}</span><input inputMode="decimal" value={v1} onChange={(ev) => setV1(ev.target.value)} /></label>
            <label className="toggle small"><input type="checkbox" checked={status === 'sweet'} onChange={(ev) => setStatus(ev.target.checked ? 'sweet' : 'plain')} />단 것</label>
          </>
        )}
        {e.type === 'appointment' && (
          <>
            <label className="field"><span>어디</span><input value={item} onChange={(ev) => setItem(ev.target.value)} /></label>
            <label className="field"><span>메모</span><input value={ctx} placeholder="예: 피검사, 공복으로 가기" onChange={(ev) => setCtx(ev.target.value)} /></label>
          </>
        )}
        {e.type === 'period' && (
          <>
            <div className="field"><span>무엇</span>
              <div className="chips">{([['start', '시작'], ['end', '끝'], ['flow', '양만 기록']] as const).map(([k, l]) => <button key={k} type="button" className={`chip ${status === k ? 'on' : ''}`} onClick={() => setStatus(k)}>{l}</button>)}</div>
            </div>
            <div className="field"><span>양</span>
              <div className="chips">{['', '비침', '적음', '보통', '많음'].map((s) => <button key={s} type="button" className={`chip ${ctx === s ? 'on' : ''}`} onClick={() => setCtx(s)}>{s || '안 적음'}</button>)}</div>
            </div>
          </>
        )}

        {error && <p className="error" role="alert">{error}</p>}
        <div className="sheet-actions">
          <button type="button" className="btn danger" disabled={busy} onClick={remove}>삭제</button>
          <span className="grow" />
          <button type="button" className="btn" onClick={onClose}>닫기</button>
          <button type="button" className="btn primary" disabled={busy} onClick={save}>저장</button>
        </div>
      </div>
    </div>
  );
}
