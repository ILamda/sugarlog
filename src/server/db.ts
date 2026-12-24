import type { EventRow, LexRow, Rx, Settings } from '../shared/types';
import type { LexEntry } from '../parser';
import { DEFAULT_SETTINGS } from '../shared/types';

export interface User { id: string; email: string; timezone: string; settings: Settings }

export const uuid = () => crypto.randomUUID();
export const nowIso = () => new Date().toISOString();

export function parseSettings(raw: string | null): Settings {
  let s: Partial<Settings> = {};
  try { s = JSON.parse(raw || '{}'); } catch { /* 기본값 */ }
  return {
    slots: { ...DEFAULT_SETTINGS.slots, ...(s.slots ?? {}) },
    checklist: { ...DEFAULT_SETTINGS.checklist, ...(s.checklist ?? {}) },
    notify: { ...DEFAULT_SETTINGS.notify, ...(s.notify ?? {}) },
    glucoseTarget: { ...DEFAULT_SETTINGS.glucoseTarget, ...(s.glucoseTarget ?? {}) },
    features: { ...DEFAULT_SETTINGS.features, ...(s.features ?? {}) },
  };
}

export function rowToRx(r: any): Rx {
  const j = (s: string, d: any) => { try { return JSON.parse(s); } catch { return d; } };
  return {
    id: r.id, name: r.name, aliases: j(r.aliases, []), kind: r.kind,
    start_date: r.start_date, total_units: r.total_units, unit_name: r.unit_name,
    daily_plan: j(r.daily_plan, {}), weekly_day: r.weekly_day, dose_mg: r.dose_mg, active: !!r.active,
  };
}

export async function listRx(db: D1Database, userId: string, activeOnly = false): Promise<Rx[]> {
  const q = `SELECT * FROM prescriptions WHERE user_id = ?${activeOnly ? ' AND active = 1' : ''} ORDER BY created_at`;
  const { results } = await db.prepare(q).bind(userId).all();
  return results.map(rowToRx);
}

export async function listLexicon(db: D1Database, userId: string): Promise<LexRow[]> {
  const { results } = await db.prepare(
    `SELECT id, phrase, kind, item, base_value, source FROM lexicon WHERE user_id = ? ORDER BY created_at DESC LIMIT 500`,
  ).bind(userId).all<LexRow>();
  return results;
}
export const toLexEntries = (rows: LexRow[]): LexEntry[] =>
  rows.map((r) => ({ phrase: r.phrase, kind: r.kind, item: r.item, base: r.base_value }));

/** 같은 표현이 있으면 덮어쓴다. 사용자가 가르친 것은 AI 결과로 덮지 않는다. */
export async function learn(db: D1Database, userId: string, e: { phrase: string; kind: string; item: string; base?: number | null; source: 'user' | 'ai' }) {
  const phrase = e.phrase.trim().slice(0, 80);
  if (!phrase) return;
  await db.prepare(
    `INSERT INTO lexicon (id, user_id, phrase, kind, item, base_value, source, created_at) VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT (user_id, kind, phrase) DO UPDATE SET item = excluded.item, base_value = excluded.base_value, source = excluded.source
     WHERE excluded.source = 'user' OR lexicon.source = 'ai'`,
  ).bind(uuid(), userId, phrase, e.kind, e.item, e.base ?? null, e.source, nowIso()).run();
}

export const EVENT_SELECT = `SELECT e.id, e.entry_id, e.type, e.occurred_at, e.local_date, e.time_precision, e.is_late,
  e.value_num, e.value_num2, e.unit, e.context, e.name, e.ref_id, p.name AS ref_name, e.slot, e.status,
  e.clause, e.classified_by, e.created_at, en.raw_text
  FROM events e LEFT JOIN prescriptions p ON p.id = e.ref_id LEFT JOIN entries en ON en.id = e.entry_id`;

export async function getEvent(db: D1Database, userId: string, id: string): Promise<EventRow | null> {
  return db.prepare(`${EVENT_SELECT} WHERE e.id = ? AND e.user_id = ? AND e.deleted_at IS NULL`).bind(id, userId).first<EventRow>();
}

export interface NewEvent {
  entry_id: string | null; type: string; occurred_at: string; local_date: string; time_precision: string;
  is_late: number; value_num?: number | null; value_num2?: number | null; unit?: string | null;
  context?: string | null; name?: string | null; ref_id?: string | null; slot?: string | null;
  status?: string | null; clause?: string | null; classified_by?: string;
}

export async function insertEvent(db: D1Database, userId: string, e: NewEvent): Promise<EventRow> {
  const id = uuid();
  const ts = nowIso();
  await db.prepare(
    `INSERT INTO events (id, user_id, entry_id, type, occurred_at, local_date, time_precision, is_late,
      value_num, value_num2, unit, context, name, ref_id, slot, status, clause, classified_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(
    id, userId, e.entry_id, e.type, e.occurred_at, e.local_date, e.time_precision, e.is_late,
    e.value_num ?? null, e.value_num2 ?? null, e.unit ?? null, e.context ?? null, e.name ?? null,
    e.ref_id ?? null, e.slot ?? null, e.status ?? null, e.clause ?? null, e.classified_by ?? 'rule', ts, ts,
  ).run();
  return (await getEvent(db, userId, id))!;
}
