import { addDays, localDateStr, toLocal } from '../parser/time';
import { eventLabel, type Rx, type TodayData } from '../shared/types';
import { planSlots } from './ingest';
import { listRx, type User } from './db';

const WD = '일월화수목금토';

export interface MedEv { id: string; ref_id: string; slot: string; status: string; value_num: number | null; occurred_at: string }

export function medRows(rx: Rx, user: User, evs: MedEv[]): TodayData['meds'] {
  const mine = evs.filter((e) => e.ref_id === rx.id);
  const slots = Object.keys(rx.daily_plan).some((k) => rx.daily_plan[k] > 0)
    ? planSlots(rx, user)
    : [...new Set(mine.map((e) => e.slot))];
  for (const e of mine) if (!slots.includes(e.slot)) slots.push(e.slot);
  let surplus = 0;
  const rows = slots.map((slot) => {
    const plan = rx.daily_plan[slot] ?? 0;
    const es = mine.filter((e) => e.slot === slot);
    const taken = es.filter((e) => e.status === 'taken');
    const e = taken[0] ?? es[0];
    const bags = taken.reduce((a, x) => a + (x.value_num ?? 1), 0);
    if (taken.length) surplus += Math.max(0, bags - Math.max(plan, 1));
    return {
      rxId: rx.id, rxName: rx.name, unit: rx.unit_name, slot, plan: plan || 1,
      state: (taken.length ? 'taken' : e ? 'skipped' : 'none') as TodayData['meds'][number]['state'],
      bags: taken.length ? bags : null, at: e?.occurred_at ?? null, eventId: e?.id ?? null,
    };
  });
  // 다른 때 더 먹은 분량으로 빈 칸을 채운다
  for (const r of rows) {
    if (r.state === 'none' && surplus >= r.plan) { r.state = 'covered'; surplus -= r.plan; }
  }
  return rows;
}

export async function buildToday(db: D1Database, user: User): Promise<TodayData> {
  const now = new Date();
  const tz = user.timezone;
  const today = localDateStr(now, tz);
  const yesterday = addDays(today, -1);
  const rxs = await listRx(db, user.id, true);
  const pills = rxs.filter((r) => r.kind === 'pill');
  const injs = rxs.filter((r) => r.kind === 'injection');

  const { results: medEvs } = await db.prepare(
    `SELECT id, ref_id, slot, status, value_num, occurred_at, local_date FROM events
     WHERE user_id = ? AND type = 'med' AND local_date IN (?, ?) AND deleted_at IS NULL ORDER BY occurred_at`,
  ).bind(user.id, today, yesterday).all<MedEv & { local_date: string }>();

  const meds = pills.flatMap((rx) => medRows(rx, user, medEvs.filter((e) => e.local_date === today)));
  const yesterdayMissing = pills
    .filter((rx) => !rx.start_date || rx.start_date <= yesterday)
    .flatMap((rx) => medRows(rx, user, medEvs.filter((e) => e.local_date === yesterday)))
    .filter((r) => r.state === 'none').length;

  const upcoming: TodayData['upcoming'] = [];
  const injections: TodayData['injections'] = [];
  const dow = toLocal(now, tz).getUTCDay();
  for (const rx of injs) {
    if (rx.weekly_day == null) continue;
    const lastDue = addDays(today, -((dow - rx.weekly_day + 7) % 7));
    const done = await db.prepare(
      `SELECT id, occurred_at, value_num FROM events WHERE user_id = ? AND type = 'injection' AND status = 'taken'
       AND deleted_at IS NULL AND local_date >= ? AND (ref_id = ? OR ref_id IS NULL) ORDER BY occurred_at DESC LIMIT 1`,
    ).bind(user.id, addDays(lastDue, -2), rx.id).first<{ id: string; occurred_at: string; value_num: number | null }>();
    const started = !rx.start_date || rx.start_date <= lastDue;
    if (lastDue === today || (!done && started)) {
      injections.push({
        rxId: rx.id, name: rx.name, dueDate: lastDue,
        state: done ? 'done' : lastDue === today ? 'due' : 'overdue',
        eventId: done?.id ?? null, at: done?.occurred_at ?? null, dose: done?.value_num ?? rx.dose_mg,
      });
    }
    if (done || !started || lastDue === today) {
      const next = lastDue === today && !done ? null : addDays(lastDue, 7);
      if (next) {
        const diff = Math.round((Date.parse(next) - Date.parse(today)) / 86400000);
        upcoming.push({ title: `${rx.name} 주사`, sub: `${WD[rx.weekly_day]}요일 (${diff}일 후)` });
      }
    }
  }

  const { results: appts } = await db.prepare(
    `SELECT occurred_at, time_precision, name, context FROM events WHERE user_id = ? AND type = 'appointment' AND deleted_at IS NULL
     AND occurred_at >= ? ORDER BY occurred_at LIMIT 5`,
  ).bind(user.id, new Date(now.getTime() - 2 * 3600000).toISOString()).all<{ occurred_at: string; time_precision: string; name: string | null; context: string | null }>();
  for (const a of appts) {
    const L = toLocal(new Date(a.occurred_at), tz);
    const d = localDateStr(new Date(a.occurred_at), tz);
    const diff = Math.round((Date.parse(d) - Date.parse(today)) / 86400000);
    const when = `${diff === 0 ? '오늘' : diff === 1 ? '내일' : `${L.getUTCMonth() + 1}월 ${L.getUTCDate()}일 ${WD[L.getUTCDay()]}`}${a.time_precision === 'day' ? '' : ` ${L.toISOString().slice(11, 16)}`}`;
    upcoming.push({ title: `${a.name ?? '병원'}${a.context ? ` · ${a.context}` : ''}`, sub: when });
  }

  // 남은 약
  for (const rx of pills) {
    if (rx.total_units == null) continue;
    const perDay = Object.values(rx.daily_plan).reduce((a, b) => a + (b || 0), 0);
    if (!perDay) continue;
    const used = await db.prepare(
      `SELECT COALESCE(SUM(COALESCE(value_num, 1)), 0) AS n FROM events WHERE user_id = ? AND type = 'med' AND ref_id = ?
       AND status = 'taken' AND deleted_at IS NULL AND local_date >= ?`,
    ).bind(user.id, rx.id, rx.start_date ?? '0000-00-00').first<{ n: number }>();
    const left = rx.total_units - (used?.n ?? 0);
    const days = Math.floor(left / perDay);
    if (days <= 7) upcoming.push({ title: rx.name, sub: left <= 0 ? '남은 약 없음' : `약 ${days}일분 남음 (${+left.toFixed(1)}${rx.unit_name})` });
  }

  const extras: TodayData['extras'] = [];
  for (const kind of ['weight', 'glucose'] as const) {
    if (!user.settings.checklist[kind]) continue;
    const e = await db.prepare(
      `SELECT * FROM events WHERE user_id = ? AND type = ? AND local_date = ? AND deleted_at IS NULL ORDER BY occurred_at DESC LIMIT 1`,
    ).bind(user.id, kind, today).first<any>();
    extras.push({ kind, done: !!e, text: e ? eventLabel(e) : null });
  }

  return { date: today, meds, injections, extras, upcoming, yesterdayMissing, hasRx: rxs.length > 0 };
}
