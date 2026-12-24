import { addDays, localDateStr } from '../parser/time';
import type { Rx, TrendsData } from '../shared/types';
import { listRx, type User } from './db';

interface Ev {
  type: string; occurred_at: string; local_date: string; value_num: number | null; value_num2: number | null;
  context: string | null; name: string | null; ref_id: string | null; slot: string | null; status: string | null;
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const dayDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/** 생리 기간: 시작 기록 기준, 끝 기록이 없으면 평소 기간으로 추정 */
export function buildPeriods(evs: Ev[], today: string) {
  const starts = [...new Set(evs.filter((e) => e.type === 'period' && e.status === 'start').map((e) => e.local_date))].sort();
  const ends = evs.filter((e) => e.type === 'period' && e.status === 'end').map((e) => e.local_date).sort();
  // 며칠 간격으로 또 적힌 시작은 같은 주기로 본다
  const cycles = starts.filter((s, i) => i === 0 || dayDiff(starts[i - 1], s) > 10);
  const known = cycles.map((s) => ends.find((e) => e >= s && dayDiff(s, e) <= 14)).filter(Boolean) as string[];
  const lengths = cycles.map((s, i) => (known[i] ? dayDiff(s, known[i]) + 1 : null)).filter((x): x is number => x != null);
  const usual = lengths.length ? Math.round(mean(lengths)) : 5;
  const periods = cycles.map((s) => {
    const end = ends.find((e) => e >= s && dayDiff(s, e) <= 14);
    const est = addDays(s, usual - 1);
    return { start: s, end: end ?? (est > today ? today : est), estimated: !end };
  });
  const gaps = cycles.slice(1).map((s, i) => dayDiff(cycles[i], s)).filter((g) => g >= 15 && g <= 90).slice(-6);
  const avgCycle = gaps.length ? Math.round(mean(gaps)) : null;
  const last = cycles[cycles.length - 1] ?? null;
  return {
    periods,
    cycle: { count: cycles.length, avgCycle, avgLength: lengths.length ? usual : null, lastStart: last, nextExpected: avgCycle && last ? addDays(last, avgCycle) : null, recentGaps: gaps },
  };
}

/** 날짜별 복약 상태. 처방의 "하루 기준" 합계와 실제 먹은 양을 비교 */
export function buildAdherence(evs: Ev[], pills: Rx[], from: string, to: string) {
  const firstMed = evs.filter((e) => e.type === 'med').map((e) => e.local_date).sort()[0];
  const days: TrendsData['med']['days'] = [];
  const slotStat = new Map<string, { taken: number; skipped: number; days: number }>();
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const active = pills.filter((r) => Object.values(r.daily_plan).some((v) => v > 0) && (!r.start_date || r.start_date <= d));
    const plan = active.reduce((a, r) => a + Object.values(r.daily_plan).reduce((x, y) => x + (y || 0), 0), 0);
    const today = evs.filter((e) => e.type === 'med' && e.local_date === d);
    const taken = today.filter((e) => e.status === 'taken').reduce((a, e) => a + (e.value_num ?? 1), 0);
    const skipped = today.filter((e) => e.status === 'skipped').length;
    // 처방이 없던 날, 첫 기록 이전의 날은 "해당 없음"
    const tracked = plan > 0 && !!firstMed && d >= firstMed;
    days.push({ date: d, plan, taken: round1(taken), skipped, tracked });
    if (!tracked) continue;
    for (const r of active) for (const [slot, n] of Object.entries(r.daily_plan)) {
      if (!(n > 0)) continue;
      const s = slotStat.get(slot) ?? { taken: 0, skipped: 0, days: 0 };
      s.days++;
      const es = today.filter((e) => e.slot === slot && (!e.ref_id || e.ref_id === r.id));
      if (es.some((e) => e.status === 'taken')) s.taken++;
      else if (es.some((e) => e.status === 'skipped')) s.skipped++;
      slotStat.set(slot, s);
    }
  }
  return { days, bySlot: [...slotStat].map(([slot, s]) => ({ slot, ...s })) };
}

export function summarize(evs: Ev[], rxs: Rx[], from: string, to: string, today: string): Omit<TrendsData, 'target' | 'periodEnabled'> {
  const inRange = evs.filter((e) => e.local_date >= from && e.local_date <= to);
  const byDate = <T>(list: Ev[], f: (es: Ev[]) => T) => {
    const m = new Map<string, Ev[]>();
    for (const e of list) m.set(e.local_date, [...(m.get(e.local_date) ?? []), e]);
    return [...m].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, es]) => ({ date, ...f(es) }));
  };

  // 체중: 하루의 마지막 값 + 7일 이동평균 (범위 밖 앞쪽 값도 평균에 사용)
  const allW = byDate(evs.filter((e) => e.type === 'weight' && e.value_num != null), (es) => ({ value: es[es.length - 1].value_num! }));
  const weight = allW.filter((w) => w.date >= from && w.date <= to).map((w) => {
    const win = allW.filter((x) => x.date <= w.date && x.date > addDays(w.date, -7));
    return { date: w.date, value: w.value, avg7: round1(mean(win.map((x) => x.value))) };
  });

  const glucose = inRange.filter((e) => e.type === 'glucose' && e.value_num != null).map((e) => ({
    at: e.occurred_at, date: e.local_date, value: e.value_num!,
    group: (/공복|식전/.test(e.context ?? '') ? 'fasting' : /식후/.test(e.context ?? '') ? 'post' : 'other') as 'fasting' | 'post' | 'other',
    context: e.context,
  }));

  const mood = byDate(inRange.filter((e) => e.type === 'mood' && e.value_num != null), (es) => ({ value: round1(mean(es.map((e) => e.value_num!))), n: es.length }));

  const sym = new Map<string, { days: Set<string>; vals: number[] }>();
  for (const e of inRange) {
    if (e.type !== 'symptom' || !(e.value_num! > 0)) continue;
    const k = e.name && e.name !== '기타' ? e.name : '기타';
    const s = sym.get(k) ?? { days: new Set(), vals: [] };
    s.days.add(e.local_date); s.vals.push(e.value_num!);
    sym.set(k, s);
  }
  const symptoms = [...sym].map(([name, s]) => ({ name, days: s.days.size, avg: round1(mean(s.vals)), max: Math.max(...s.vals) }))
    .sort((a, b) => b.days - a.days || b.avg - a.avg);

  const injAll = evs.filter((e) => e.type === 'injection' && e.status !== 'skipped').sort((a, b) => (a.occurred_at < b.occurred_at ? -1 : 1));
  const injections = injAll.filter((e) => e.local_date >= from && e.local_date <= to)
    .map((e) => ({ at: e.occurred_at, date: e.local_date, name: e.name ?? '주사', dose: e.value_num, site: e.context }));

  // 간식: 끼니를 뺀 먹은 것 (간식·야식·음료)
  const snackEvs = inRange.filter((e) => e.type === 'food' && e.context !== '식사');
  const foodDays = byDate(snackEvs, (es) => ({ snacks: es.length, sweets: es.filter((e) => e.status === 'sweet').length }));
  const topMap = new Map<string, number>();
  for (const e of snackEvs) if (e.name) topMap.set(e.name, (topMap.get(e.name) ?? 0) + 1);
  const food = { days: foodDays, top: [...topMap].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n).slice(0, 8), total: snackEvs.length };

  const med = buildAdherence(evs, rxs.filter((r) => r.kind === 'pill'), from, to);
  const { periods, cycle } = buildPeriods(evs, today);

  // 함께 보기: 주사 후 1~3일의 메스꺼움 vs 그 외 날 (단순 비교, 원인 주장 아님)
  let together: TrendsData['together'] = null;
  if (injAll.length >= 2) {
    const after = new Set<string>();
    for (const i of injAll) for (let k = 1; k <= 3; k++) after.add(addDays(i.local_date, k));
    const nausea = new Map<string, number>();
    for (const e of inRange) if (e.type === 'symptom' && (e.name === '메스꺼움' || e.name === '구토') && e.value_num! > 0)
      nausea.set(e.local_date, Math.max(nausea.get(e.local_date) ?? 0, e.value_num!));
    const a = { days: 0, with: 0, vals: [] as number[] }, o = { days: 0, with: 0, vals: [] as number[] };
    const start = injAll[0].local_date > from ? injAll[0].local_date : from;
    for (let d = start; d <= (to < today ? to : today); d = addDays(d, 1)) {
      const g = after.has(d) ? a : o;
      g.days++;
      if (nausea.has(d)) { g.with++; g.vals.push(nausea.get(d)!); }
    }
    if (a.days >= 3 && o.days >= 3 && a.with + o.with > 0)
      together = { afterDays: a.days, afterWith: a.with, afterAvg: a.with ? round1(mean(a.vals)) : null, otherDays: o.days, otherWith: o.with, otherAvg: o.with ? round1(mean(o.vals)) : null };
  }

  return { from, to, weight, glucose, mood, symptoms, injections, med, food, periods: periods.filter((p) => p.end >= from && p.start <= to), cycle, together };
}

export async function buildTrends(db: D1Database, user: User, days: number | null): Promise<TrendsData> {
  const today = localDateStr(new Date(), user.timezone);
  const { results } = await db.prepare(
    `SELECT type, occurred_at, local_date, value_num, value_num2, context, name, ref_id, slot, status FROM events
     WHERE user_id = ? AND deleted_at IS NULL AND type != 'note' AND type != 'appointment' AND local_date <= ? ORDER BY occurred_at`,
  ).bind(user.id, today).all<Ev>();
  const first = results[0]?.local_date ?? today;
  const from = days ? addDays(today, -(days - 1)) : first;
  const rxs = await listRx(db, user.id, true);
  return { ...summarize(results, rxs, from, today, today), target: user.settings.glucoseTarget, periodEnabled: user.settings.features.period };
}
