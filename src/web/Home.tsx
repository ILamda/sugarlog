import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { eventLabel, type EventRow, type InputResult, type ResultItem, type TodayData } from '../shared/types';
import { api } from './api';
import type { Me } from './App';
import { EditSheet } from './EditSheet';
import { dayLabel, hm, whenLabel } from './format';
import { greeting, reply } from './voice';

export function Home({ me, goSettings }: { me: Me; goSettings: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<InputResult | null>(null);
  const [today, setToday] = useState<TodayData | null>(null);
  const [editing, setEditing] = useState<EventRow | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const loadToday = useCallback(() => api<TodayData>('/today').then(setToday).catch((e) => setError(e.message)), []);
  useEffect(() => { loadToday(); }, [loadToday]);
  // 다른 기기에서 적은 내용 반영
  useEffect(() => {
    const f = () => { if (document.visibilityState === 'visible') loadToday(); };
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, [loadToday]);

  const submit = async (ev?: FormEvent) => {
    ev?.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true); setError('');
    try {
      setResult(await api<InputResult>('/input', { body: { text: t } }));
      setText('');
      loadToday();
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
    inputRef.current?.focus();
  };

  const prefill = (s: string) => { setText(s); inputRef.current?.focus(); };

  const replaceItem = (i: number, item: ResultItem | null) =>
    setResult((r) => r && { ...r, items: item ? r.items.map((x, k) => (k === i ? item : x)) : r.items.filter((_, k) => k !== i) });

  const confirm = async (i: number, item: Extract<ResultItem, { kind: 'confirm' }>) => {
    try {
      const r = await api<{ event: EventRow }>('/events/confirm', { body: { pending: item.pending } });
      replaceItem(i, { kind: 'saved', event: r.event, warnings: [] });
      loadToday();
    } catch (e) { setError((e as Error).message); }
  };

  const undo = async () => {
    if (!result) return;
    try { await api(`/entries/${result.entryId}`, { method: 'DELETE' }); setResult(null); loadToday(); }
    catch (e) { setError((e as Error).message); }
  };

  const refreshResult = async () => {
    loadToday();
    if (!result) return;
    // 수정된 내용을 결과 카드에도 반영
    const { events } = await api<{ events: EventRow[] }>('/events?limit=200');
    setResult((r) => r && {
      ...r,
      items: r.items.flatMap((x): ResultItem[] => {
        if (x.kind !== 'saved') return [x];
        const cur = events.find((e) => e.id === x.event.id);
        return cur ? [{ ...x, event: cur }] : [];
      }),
    });
  };

  const quick = async (rxId: string, slot: string | null, status: 'taken' | 'skipped') => {
    try { await api('/quick', { body: { rxId, slot, status } }); loadToday(); }
    catch (e) { setError((e as Error).message); }
  };

  const openEvent = async (id: string | null) => {
    if (!id) return;
    const { events } = await api<{ events: EventRow[] }>('/events?limit=200');
    const e = events.find((x) => x.id === id);
    if (e) setEditing(e);
  };

  const savedCount = result?.items.filter((x) => x.kind === 'saved').length ?? 0;
  const multiRx = today ? new Set(today.meds.map((m) => m.rxId)).size > 1 : false;
  const empty = today && !today.meds.length && !today.injections.length && !today.extras.length;

  return (
    <>
      <header className="brand">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden><rect x="3" y="3" width="18" height="18" rx="6" fill="var(--accent)" /><path d="M7.5 14c1.8 0 2-5 4.5-5s2.7 5 4.5 5" fill="none" stroke="var(--accent-fg)" strokeWidth="1.8" strokeLinecap="round" /></svg>
        <span>SugarLog</span>
      </header>
      <p className="today-date">{today ? dayLabel(today.date, true).replace('오늘 · ', '') : '\u00a0'}</p>
      <h1 className="greet"><label htmlFor="entry">{greeting(today, me.settings.slots, new Date())}</label></h1>

      <form className="entry" onSubmit={submit}>
        <textarea
          ref={inputRef} rows={1} value={text} id="entry" placeholder="편하게 말해 주세요" enterKeyHint="send"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
        />
        <button className="btn primary" disabled={busy || !text.trim()}>기록</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}

      {result && (
        <section className="result" aria-live="polite">
          {result.items.length === 0 && <p className="muted">무슨 말인지 잘 못 알아들었어요. 조금만 다르게 말해 줄래요?</p>}
          {reply(result) && <p className="reply">{reply(result)}</p>}
          {result.items.map((it, i) => {
            if (it.kind === 'answer') return <p key={i} className="answer">{it.message}</p>;
            if (it.kind === 'confirm') return (
              <div key={i} className="confirm">
                <p>{it.message}</p>
                <div className="chips">
                  <button className="chip" onClick={() => replaceItem(i, null)}>추가 안 함</button>
                  <button className="chip" onClick={() => confirm(i, it)}>추가</button>
                </div>
              </div>
            );
            const e = it.event;
            return (
              <div key={i} className="saved">
                <div className="saved-line">
                  <span className="check" aria-hidden>✓</span>
                  <span className="grow">{eventLabel(e)} <span className="muted">· {whenLabel(e)}{e.is_late ? ' · 늦은 기록' : ''}</span></span>
                  <button className="link" onClick={() => setEditing(e)}>수정</button>
                </div>
                {it.warnings.map((w) => <p key={w} className="muted small indent">{w}</p>)}
                {e.type === 'note' && /\d/.test(e.clause ?? '') && (
                  <p className="muted small indent">숫자가 있는데 종류를 모르겠어요. ‘수정’에서 종류를 골라 주세요.</p>
                )}
                {e.type === 'symptom' && e.name === '기타' && (
                  <p className="muted small indent">처음 보는 표현이에요. ‘수정’에서 어떤 증상인지 고르면 다음부터 알아서 기록해요.</p>
                )}
              </div>
            );
          })}
          <div className="result-actions">
            {savedCount > 0 && <button className="link" onClick={undo}>되돌리기</button>}
            <button className="link" onClick={() => setResult(null)}>닫기</button>
          </div>
        </section>
      )}

      <section>
        <h2>오늘</h2>
        {!today && <p className="muted">불러오는 중</p>}
        {empty && (
          <p className="muted">
            아직 체크리스트가 없어요. <button className="link" onClick={goSettings}>설정에서 처방을 등록</button>하면 여기에 오늘 챙길 것이 나타나요.
          </p>
        )}
        <ul className="checklist">
          {today?.meds.map((m) => {
            const name = `${m.slot} ${multiRx ? m.rxName : '약'}`;
            if (m.state === 'covered') return (
              <li key={m.rxId + m.slot} className="covered"><span className="box" aria-hidden>–</span><span className="grow">{name}</span><span className="muted small">다른 때 함께 먹음</span></li>
            );
            const done = m.state !== 'none';
            return (
              <li key={m.rxId + m.slot} className={done ? 'done' : ''}>
                <button
                  className="row" aria-pressed={done}
                  onClick={() => (done ? openEvent(m.eventId) : quick(m.rxId, m.slot, 'taken'))}
                >
                  <span className={`box ${m.state}`} aria-hidden>{m.state === 'taken' ? '✓' : m.state === 'skipped' ? '×' : ''}</span>
                  <span className="grow">{name}{m.state === 'taken' && m.bags && m.bags !== 1 ? ` ${m.bags}${m.unit}` : ''}</span>
                  <span className="muted small">{m.state === 'skipped' ? '안 먹음' : m.at ? hm(m.at) : ''}</span>
                </button>
                {!done && <button className="link small" onClick={() => quick(m.rxId, m.slot, 'skipped')}>안 먹음</button>}
              </li>
            );
          })}
          {today?.injections.map((j) => (
            <li key={j.rxId} className={j.state === 'done' ? 'done' : ''}>
              <button className="row" aria-pressed={j.state === 'done'} onClick={() => (j.state === 'done' ? openEvent(j.eventId) : quick(j.rxId, null, 'taken'))}>
                <span className={`box ${j.state === 'done' ? 'taken' : ''}`} aria-hidden>{j.state === 'done' ? '✓' : ''}</span>
                <span className="grow">{j.name} 주사{j.dose ? ` ${j.dose}mg` : ''}</span>
                <span className="muted small">{j.state === 'done' && j.at ? whenLabel({ occurred_at: j.at, time_precision: 'exact' }) : j.state === 'overdue' ? `${dayLabel(j.dueDate)} 예정 · 기록 없음` : '오늘'}</span>
              </button>
            </li>
          ))}
          {today?.extras.map((x) => (
            <li key={x.kind} className={x.done ? 'done' : ''}>
              <button className="row" aria-pressed={x.done} onClick={() => prefill(x.kind === 'weight' ? '몸무게 ' : '혈당 ')}>
                <span className={`box ${x.done ? 'taken' : ''}`} aria-hidden>{x.done ? '✓' : ''}</span>
                <span className="grow">{x.done ? x.text : x.kind === 'weight' ? '체중' : '혈당'}</span>
                {!x.done && <span className="muted small">눌러서 적기</span>}
              </button>
            </li>
          ))}
        </ul>
        {!!today?.yesterdayMissing && (
          <p className="muted small">어제 기록이 없는 약이 {today.yesterdayMissing}개 있어요. <button className="link small" onClick={() => prefill('어제 ')}>어제 것 적기</button></p>
        )}
      </section>

      {!!today?.upcoming.length && (
        <section>
          <h2>다음 일정</h2>
          <ul className="upcoming">
            {today.upcoming.map((u) => <li key={u.title + u.sub}><span className="grow">{u.title}</span><span className="muted">{u.sub}</span></li>)}
          </ul>
        </section>
      )}

      {editing && <EditSheet event={editing} onClose={() => setEditing(null)} onChanged={refreshResult} />}
    </>
  );
}
