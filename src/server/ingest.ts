import { parseClause, parseInput, patternOf, phraseOf, type ItemType, type LexEntry, type ParseCtx, type ParsedItem } from '../parser';
import { AI_DAILY_LIMIT, AI_MIN_CONF, classifyWithAI, type AiEnv, type AiLabel } from './ai';
import { addDays, atLocal, localDateStr, toLocal } from '../parser/time';
import { eventLabel, SLOT_ORDER, type InputResult, type ResultItem, type Rx } from '../shared/types';
import { insertEvent, learn, listLexicon, listRx, nowIso, toLexEntries, uuid, type NewEvent, type User } from './db';

const LATE_MS = 3 * 3600000;
const WD = '일월화수목금토';

export function fmtWhen(iso: string, tz: string, now = new Date(), precision = 'exact'): string {
  const d = new Date(iso);
  const day = localDateStr(d, tz);
  const today = localDateStr(now, tz);
  const L = toLocal(d, tz);
  const hm = L.toISOString().slice(11, 16);
  let dayLabel: string;
  if (day === today) dayLabel = '오늘';
  else if (day === addDays(today, -1)) dayLabel = '어제';
  else dayLabel = `${L.getUTCMonth() + 1}/${L.getUTCDate()}(${WD[L.getUTCDay()]})`;
  return precision === 'day' ? dayLabel : `${dayLabel} ${hm}`;
}

export function planSlots(rx: Rx, user: User): string[] {
  const keys = Object.keys(rx.daily_plan).filter((k) => rx.daily_plan[k] > 0);
  const base = keys.length ? keys : Object.keys(user.settings.slots);
  return [...base].sort((a, b) => (SLOT_ORDER.indexOf(a) + 99) % 99 - (SLOT_ORDER.indexOf(b) + 99) % 99);
}

export function ctxFor(user: User, rxs: Rx[], now: Date, lexicon: LexEntry[] = []): ParseCtx {
  return {
    now, tz: user.timezone, slots: user.settings.slots, lexicon,
    prescriptions: rxs.map((r) => ({ id: r.id, name: r.name, aliases: r.aliases, kind: r.kind, doseMg: r.dose_mg })),
  };
}

export function toNewEvent(it: ParsedItem, user: User, entryId: string | null, recordedAt: Date): NewEvent {
  return {
    entry_id: entryId,
    type: it.type,
    occurred_at: it.occurredAt.toISOString(),
    local_date: localDateStr(it.occurredAt, user.timezone),
    time_precision: it.precision,
    is_late: recordedAt.getTime() - it.occurredAt.getTime() > LATE_MS ? 1 : 0,
    value_num: it.value ?? null,
    value_num2: it.value2 ?? null,
    unit: it.unit ?? null,
    context: it.context ?? null,
    name: it.name ?? null,
    ref_id: it.rxId ?? null,
    slot: it.slot ?? null,
    status: it.status ?? null,
    clause: it.clause,
    classified_by: it.by === 'ai' ? 'ai' : it.by === 'learned' ? 'user' : 'rule',
  };
}

async function ensurePillRx(db: D1Database, user: User, rxs: Rx[]): Promise<Rx> {
  const pill = rxs.find((r) => r.kind === 'pill');
  if (pill) return pill;
  const rx: Rx = {
    id: uuid(), name: '약', aliases: [], kind: 'pill', start_date: null, total_units: null,
    unit_name: '봉지', daily_plan: {}, weekly_day: null, dose_mg: null, active: true,
  };
  await db.prepare(
    `INSERT INTO prescriptions (id, user_id, name, aliases, kind, unit_name, daily_plan, active, created_at) VALUES (?,?,?,?,?,?,?,1,?)`,
  ).bind(rx.id, user.id, rx.name, '[]', 'pill', rx.unit_name, '{}', nowIso()).run();
  rxs.push(rx);
  return rx;
}

async function handleMed(db: D1Database, user: User, rxs: Rx[], it: ParsedItem, ev: NewEvent, now: Date): Promise<ResultItem> {
  const rx = rxs.find((r) => r.id === it.rxId && r.kind === 'pill') ?? await ensurePillRx(db, user, rxs);
  ev.ref_id = rx.id;
  ev.unit = rx.unit_name;
  const { results: dayEvents } = await db.prepare(
    `SELECT id, slot, status, value_num, occurred_at FROM events
     WHERE user_id = ? AND type = 'med' AND ref_id = ? AND local_date = ? AND deleted_at IS NULL`,
  ).bind(user.id, rx.id, ev.local_date).all<{ id: string; slot: string; status: string; value_num: number | null; occurred_at: string }>();

  const slots = planSlots(rx, user);
  if (!ev.slot) {
    const dist = (s: string) => Math.abs(atLocal(ev.local_date, user.settings.slots[s] ?? '12:00', user.timezone).getTime() - it.occurredAt.getTime());
    const free = slots.filter((s) => !dayEvents.some((e) => e.slot === s));
    const pool = free.length ? free : slots;
    ev.slot = [...pool].sort((a, b) => dist(a) - dist(b))[0] ?? '아침';
  }
  if (ev.status === 'taken') ev.value_num = it.value ?? rx.daily_plan[ev.slot] ?? 1;

  const label = eventLabel({ ...ev, ref_name: rx.name });
  const same = dayEvents.find((e) => e.slot === ev.slot);
  if (same) {
    const what = same.status === 'skipped' ? '건너뜀' : `${+(same.value_num ?? 1)}${rx.unit_name}`;
    return {
      kind: 'confirm', label, pending: ev,
      message: `${ev.slot} ${rx.name} 기록이 이미 있어요 (${fmtWhen(same.occurred_at, user.timezone, now)}, ${what}). 한 번 더 추가할까요?`,
    };
  }
  const planTotal = Object.values(rx.daily_plan).reduce((a, b) => a + (b || 0), 0);
  if (ev.status === 'taken' && planTotal > 0) {
    const taken = dayEvents.filter((e) => e.status === 'taken').reduce((a, e) => a + (e.value_num ?? 1), 0);
    if (taken + (ev.value_num ?? 1) > planTotal) {
      return {
        kind: 'confirm', label, pending: ev,
        message: `이걸 더하면 하루 합계가 ${taken + (ev.value_num ?? 1)}${rx.unit_name}로, 처방 기준(${planTotal}${rx.unit_name})보다 많아요. 그대로 기록할까요?`,
      };
    }
  }
  return { kind: 'saved', event: await insertEvent(db, user.id, ev), warnings: it.warnings };
}

async function handleInjection(db: D1Database, user: User, it: ParsedItem, ev: NewEvent, now: Date): Promise<ResultItem> {
  if (ev.status === 'taken') {
    const recent = await db.prepare(
      `SELECT occurred_at FROM events WHERE user_id = ? AND type = 'injection' AND status = 'taken'
       AND deleted_at IS NULL AND local_date >= ? AND local_date <= ? ORDER BY occurred_at DESC LIMIT 1`,
    ).bind(user.id, addDays(ev.local_date, -3), addDays(ev.local_date, 3)).first<{ occurred_at: string }>();
    if (recent) {
      return {
        kind: 'confirm', label: eventLabel(ev), pending: ev,
        message: `${fmtWhen(recent.occurred_at, user.timezone, now)}에 주사 기록이 이미 있어요. 한 번 더 추가할까요?`,
      };
    }
  }
  return { kind: 'saved', event: await insertEvent(db, user.id, ev), warnings: it.warnings };
}

async function handleWeight(db: D1Database, user: User, it: ParsedItem, ev: NewEvent): Promise<ResultItem> {
  const v = ev.value_num!;
  const label = eventLabel(ev);
  if (v < 30 || v > 300)
    return { kind: 'confirm', label, pending: ev, message: `체중 ${v}kg이 맞나요? 보통 범위(30~300kg) 밖이에요.` };
  const last = await db.prepare(
    `SELECT value_num FROM events WHERE user_id = ? AND type = 'weight' AND deleted_at IS NULL ORDER BY occurred_at DESC LIMIT 1`,
  ).bind(user.id).first<{ value_num: number }>();
  if (last && Math.abs(last.value_num - v) >= 5)
    return { kind: 'confirm', label, pending: ev, message: `직전 기록(${last.value_num}kg)과 ${Math.abs(+(v - last.value_num).toFixed(1))}kg 차이가 나요. ${v}kg이 맞나요?` };
  return { kind: 'saved', event: await insertEvent(db, user.id, ev), warnings: it.warnings };
}

async function answer(db: D1Database, user: User, rxs: Rx[], it: ParsedItem, now: Date): Promise<ResultItem> {
  const tz = user.timezone;
  const last = async (type: string) => db.prepare(
    `SELECT * FROM events WHERE user_id = ? AND type = ? AND deleted_at IS NULL ORDER BY occurred_at DESC LIMIT 1`,
  ).bind(user.id, type).first<any>();
  if (it.queryOf === 'med') {
    const day = localDateStr(it.occurredAt, tz);
    const dayLabel = fmtWhen(it.occurredAt.toISOString(), tz, now, 'day');
    const { results } = await db.prepare(
      `SELECT e.slot, e.status, e.value_num, e.unit, e.occurred_at FROM events e
       WHERE e.user_id = ? AND e.type = 'med' AND e.local_date = ? AND e.deleted_at IS NULL ORDER BY e.occurred_at`,
    ).bind(user.id, day).all<any>();
    const rows = it.slot ? results.filter((r) => r.slot === it.slot) : results;
    const who = it.slot ? `${it.slot} 약` : '약';
    if (!rows.length) return { kind: 'answer', message: `${dayLabel} ${who} 기록은 아직 없어요.` };
    const parts = rows.map((r) => {
      const hm = fmtWhen(r.occurred_at, tz, now).split(' ').pop();
      return r.status === 'skipped' ? `${r.slot} 건너뜀` : `${r.slot} ${hm}에 ${+(r.value_num ?? 1)}${r.unit ?? '봉지'}`;
    });
    return { kind: 'answer', message: `${dayLabel} 기록: ${parts.join(', ')}` };
  }
  if (it.queryOf === 'injection') {
    const e = await last('injection');
    return { kind: 'answer', message: e ? `마지막 주사 기록: ${fmtWhen(e.occurred_at, tz, now)} · ${eventLabel(e)}` : '주사 기록이 아직 없어요.' };
  }
  if (it.queryOf === 'weight' || it.queryOf === 'glucose') {
    const e = await last(it.queryOf);
    return { kind: 'answer', message: e ? `마지막 기록: ${fmtWhen(e.occurred_at, tz, now)} · ${eventLabel(e)}` : '기록이 아직 없어요.' };
  }
  return { kind: 'answer', message: '질문으로 보여서 기록하지 않았어요. 지금은 약·주사·체중·혈당에 대한 질문만 답할 수 있어요.' };
}

export async function handleItem(db: D1Database, user: User, rxs: Rx[], it: ParsedItem, entryId: string | null, now: Date): Promise<ResultItem> {
  if (it.type === 'query') return answer(db, user, rxs, it, now);
  const ev = toNewEvent(it, user, entryId, now);
  if (it.type === 'med') return handleMed(db, user, rxs, it, ev, now);
  if (it.type === 'injection') return handleInjection(db, user, it, ev, now);
  if (it.type === 'weight') return handleWeight(db, user, it, ev);
  if (it.type === 'period' && ev.status === 'start') {
    const recent = await db.prepare(
      `SELECT local_date FROM events WHERE user_id = ? AND type = 'period' AND status = 'start' AND deleted_at IS NULL
       AND local_date >= ? AND local_date <= ? ORDER BY local_date DESC LIMIT 1`,
    ).bind(user.id, addDays(ev.local_date, -10), addDays(ev.local_date, 10)).first<{ local_date: string }>();
    if (recent) {
      // 이미 시작이 적힌 주기: 양 정보가 있으면 그것만 남긴다
      if (ev.context) { ev.status = 'flow'; ev.value_num = null; ev.occurred_at = now.toISOString(); ev.local_date = localDateStr(now, user.timezone); }
      else return { kind: 'answer', message: `생리 시작은 ${fmtWhen(recent.local_date + 'T12:00:00Z', 'UTC', now, 'day')}로 이미 기록돼 있어요.` };
    }
  }
  if (it.type === 'appointment') {
    ev.is_late = 0;
    const same = await db.prepare(
      `SELECT 1 FROM events WHERE user_id = ? AND type = 'appointment' AND occurred_at = ? AND deleted_at IS NULL`,
    ).bind(user.id, ev.occurred_at).first();
    if (same) return { kind: 'answer', message: '같은 시각의 예약이 이미 기록돼 있어요.' };
  }
  if (it.type === 'glucose' && (ev.value_num! < 20 || ev.value_num! > 600))
    return { kind: 'confirm', label: eventLabel(ev), pending: ev, message: `혈당 ${ev.value_num}mg/dL이 맞나요? 보통 범위 밖이에요.` };
  return { kind: 'saved', event: await insertEvent(db, user.id, ev), warnings: it.warnings };
}

const CRISIS_MESSAGE = '많이 힘드신 것 같아요. 혼자 견디기 어려우면 자살예방상담전화 109(24시간, 무료)로 이야기할 수 있어요.';

const AI_TO_TYPE: Record<AiLabel, ItemType> = {
  weight: 'weight', glucose: 'glucose', blood_pressure: 'blood_pressure', medication: 'med', injection: 'injection',
  mood_negative: 'mood', mood_positive: 'mood', symptom: 'symptom', food: 'food', note: 'note',
};

/** 규칙으로 못 잡은 절만 AI에게 종류를 묻고, 값 해석은 다시 서버 규칙으로 한다 */
async function refineWithAI(db: D1Database, env: AiEnv, user: User, ctx: ParseCtx, items: ParsedItem[]): Promise<ParsedItem[]> {
  if (!env.AI) return items;
  const isLearnedNote = (c: string) => ctx.lexicon?.some((l) => l.kind === 'pattern' && l.phrase === patternOf(c));
  const idx = items.map((it, i) => (it.type === 'note' && !isLearnedNote(it.clause) ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return items;
  const day = localDateStr(ctx.now, user.timezone);
  const used = await db.prepare(`SELECT n FROM ai_usage WHERE user_id = ? AND day = ?`).bind(user.id, day).first<{ n: number }>();
  if ((used?.n ?? 0) >= AI_DAILY_LIMIT) return items;
  await db.prepare(`INSERT INTO ai_usage (user_id, day, n) VALUES (?,?,1) ON CONFLICT (user_id, day) DO UPDATE SET n = n + 1`).bind(user.id, day).run();

  const labels = await classifyWithAI(env, idx.map((i) => items[i].clause));
  const out: ParsedItem[][] = items.map((it) => [it]);
  for (let k = 0; k < idx.length; k++) {
    const l = labels[k];
    const it = items[idx[k]];
    if (!l || l.conf < AI_MIN_CONF) continue;
    const type = AI_TO_TYPE[l.type];
    const short = it.clause.length <= 40;
    if (type === 'note') {
      if (short) await learn(db, user.id, { phrase: patternOf(it.clause), kind: 'pattern', item: 'note', source: 'ai' });
      continue;
    }
    const polarity = l.type === 'mood_negative' ? -1 : l.type === 'mood_positive' ? 1 : undefined;
    const parsed = parseClause(it.clause, ctx, type, polarity);
    if (parsed.some((x) => x.type !== type)) continue; // 값을 못 찾으면 메모로 둔다
    for (const x of parsed) x.by = 'ai';
    out[idx[k]] = parsed;
    // 다음부터는 AI 없이 처리되도록 기억
    if (type === 'mood') {
      const phrase = phraseOf(it.clause, ctx);
      if (phrase && phrase.length <= 20) await learn(db, user.id, { phrase, kind: 'mood', item: '기분', base: (polarity ?? -1) * 2, source: 'ai' });
    } else if (short) {
      await learn(db, user.id, { phrase: patternOf(it.clause), kind: 'pattern', item: type, source: 'ai' });
    }
  }
  return out.flat();
}

export async function ingest(db: D1Database, user: User, text: string, env: AiEnv = {}, source = 'input'): Promise<InputResult> {
  const now = new Date();
  const rxs = await listRx(db, user.id, true);
  const ctx = ctxFor(user, rxs, now, toLexEntries(await listLexicon(db, user.id)));
  const items = await refineWithAI(db, env, user, ctx, parseInput(text, ctx));
  const entryId = uuid();
  await db.prepare(`INSERT INTO entries (id, user_id, raw_text, recorded_at, source) VALUES (?,?,?,?,?)`)
    .bind(entryId, user.id, text, now.toISOString(), source).run();
  const out: ResultItem[] = [];
  for (const it of items) out.push(await handleItem(db, user, rxs, it, entryId, now));
  if (items.some((it) => it.crisis)) out.push({ kind: 'answer', message: CRISIS_MESSAGE });
  return { entryId, items: out };
}
