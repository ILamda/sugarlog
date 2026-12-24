import { addDays, atLocal, localDateStr, toLocal } from '../parser/time';
import type { Rx } from '../shared/types';
import { listRx, nowIso, parseSettings, uuid, type User } from './db';
import { pushConfigured, pushToUser, type PushEnv } from './push';
import { medRows, type MedEv } from './today';

export interface Due { key: string; body: string; payload: { rxId: string; slot: string | null; inj?: boolean } }

const WINDOW_MS = 3 * 3600000; // 기준 시각이 지난 뒤 이 시간 안에만 보낸다

function inQuiet(now: Date, user: User): boolean {
  const L = toLocal(now, user.timezone);
  const cur = L.getUTCHours() * 60 + L.getUTCMinutes();
  const toMin = (s: string) => +s.slice(0, 2) * 60 + +s.slice(3, 5);
  const a = toMin(user.settings.notify.quietStart), b = toMin(user.settings.notify.quietEnd);
  return a <= b ? cur >= a && cur < b : cur >= a || cur < b;
}

/** 지금 보내야 할 "기록이 아직 없어요" 알림 목록 (이미 보낸 것 제외는 호출 쪽에서) */
export function computeDue(user: User, rxs: Rx[], todayMeds: MedEv[], recentInjection: (rx: Rx, since: string) => boolean, now: Date): Due[] {
  if (inQuiet(now, user)) return [];
  const tz = user.timezone;
  const today = localDateStr(now, tz);
  const out: Due[] = [];
  const grace = user.settings.notify.graceMin * 60000;

  for (const rx of rxs.filter((r) => r.kind === 'pill' && r.active)) {
    if (rx.start_date && rx.start_date > today) continue;
    if (!Object.values(rx.daily_plan).some((v) => v > 0)) continue;
    const many = rxs.filter((r) => r.kind === 'pill' && r.active).length > 1;
    for (const row of medRows(rx, user, todayMeds)) {
      if (row.state !== 'none' || !(rx.daily_plan[row.slot] > 0)) continue;
      const base = user.settings.slots[row.slot];
      if (!base) continue;
      const dueAt = atLocal(today, base, tz).getTime() + grace;
      if (now.getTime() < dueAt || now.getTime() > dueAt + WINDOW_MS) continue;
      out.push({
        key: `med:${rx.id}:${today}:${row.slot}`,
        body: `${row.slot} ${many ? rx.name : '약'} 기록이 아직 없어요.`,
        payload: { rxId: rx.id, slot: row.slot },
      });
    }
  }

  const dow = toLocal(now, tz).getUTCDay();
  for (const rx of rxs.filter((r) => r.kind === 'injection' && r.active && r.weekly_day != null)) {
    const back = (dow - rx.weekly_day! + 7) % 7;
    if (back > 1) continue; // 당일 저녁, 다음 날 아침 두 번만
    const dueDay = addDays(today, -back);
    if (rx.start_date && rx.start_date > dueDay) continue;
    const at = atLocal(today, back === 0 ? '20:00' : '09:00', tz).getTime();
    if (now.getTime() < at || now.getTime() > at + WINDOW_MS) continue;
    if (recentInjection(rx, addDays(dueDay, -2))) continue;
    out.push({
      key: `inj:${rx.id}:${dueDay}:${back}`,
      body: back === 0 ? `${rx.name} 주사 기록이 아직 없어요.` : `어제 ${rx.name} 주사 기록이 아직 없어요.`,
      payload: { rxId: rx.id, slot: null, inj: true },
    });
  }
  return out;
}

/** 15분마다 실행: 기기를 등록한 사용자만 확인 */
export async function runNotifications(db: D1Database, env: PushEnv, now = new Date()): Promise<number> {
  if (!pushConfigured(env)) return 0;
  const { results: users } = await db.prepare(
    `SELECT u.id, u.email, u.timezone, u.settings FROM users u WHERE EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = u.id)`,
  ).all<any>();
  let sent = 0;
  for (const row of users) {
    const user: User = { id: row.id, email: row.email, timezone: row.timezone, settings: parseSettings(row.settings) };
    const today = localDateStr(now, user.timezone);
    const rxs = await listRx(db, user.id, true);
    const { results: meds } = await db.prepare(
      `SELECT id, ref_id, slot, status, value_num, occurred_at FROM events WHERE user_id = ? AND type = 'med' AND local_date = ? AND deleted_at IS NULL`,
    ).bind(user.id, today).all<MedEv>();
    const { results: inj } = await db.prepare(
      `SELECT ref_id, local_date FROM events WHERE user_id = ? AND type = 'injection' AND status = 'taken' AND deleted_at IS NULL AND local_date >= ?`,
    ).bind(user.id, addDays(today, -4)).all<{ ref_id: string | null; local_date: string }>();
    const due = computeDue(user, rxs, meds, (rx, since) => inj.some((e) => e.local_date >= since && (!e.ref_id || e.ref_id === rx.id)), now);
    let fresh = 0;
    for (const d of due) {
      const r = await db.prepare(
        `INSERT INTO notifications_sent (id, user_id, ref_key, body, payload, sent_at) VALUES (?,?,?,?,?,?) ON CONFLICT (user_id, ref_key) DO NOTHING`,
      ).bind(uuid(), user.id, d.key, d.body, JSON.stringify(d.payload), nowIso()).run();
      if (r.meta.changes) fresh++;
    }
    if (fresh) { await pushToUser(db, env, user.id); sent += fresh; }
  }
  return sent;
}
