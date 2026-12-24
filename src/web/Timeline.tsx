import { useCallback, useEffect, useState } from 'react';
import { eventLabel, type EventRow } from '../shared/types';
import { api } from './api';
import type { Me } from './App';
import { EditSheet } from './EditSheet';
import { dayLabel, hm, ymd } from './format';

export function Timeline(_: { me: Me }) {
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState<EventRow | null>(null);
  const [error, setError] = useState('');
  const PAGE = 100;

  const load = useCallback(async (before?: string) => {
    try {
      const r = await api<{ events: EventRow[] }>(`/events?limit=${PAGE}${before ? `&before=${encodeURIComponent(before)}` : ''}`);
      setEvents((cur) => (before && cur ? [...cur, ...r.events] : r.events));
      setMore(r.events.length === PAGE);
    } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const groups = new Map<string, EventRow[]>();
  for (const e of events ?? []) {
    const k = ymd(new Date(e.occurred_at));
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }

  return (
    <>
      <h1 className="date">기록</h1>
      {error && <p className="error" role="alert">{error}</p>}
      {events === null && !error && <p className="muted">불러오는 중</p>}
      {events?.length === 0 && <p className="muted">아직 기록이 없어요. 홈에서 한 줄 적어 보세요.</p>}
      {[...groups].map(([day, list]) => (
        <section key={day}>
          <h2>{dayLabel(day, true)}</h2>
          <ul className="timeline">
            {list.map((e) => (
              <li key={e.id}>
                <button className="row" onClick={() => setEditing(e)}>
                  <span className="time muted">{e.time_precision === 'day' ? '–' : hm(e.occurred_at)}</span>
                  <span className="grow">
                    {eventLabel(e)}
                    {!!e.is_late && <span className="muted small"> · {dayLabel(ymd(new Date(e.created_at)))} {hm(e.created_at)} 입력</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {more && events && <button className="btn" onClick={() => load(events[events.length - 1].occurred_at)}>더 보기</button>}
      {editing && <EditSheet event={editing} onClose={() => setEditing(null)} onChanged={() => load()} />}
    </>
  );
}
