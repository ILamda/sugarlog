import type { ParseCtx, Precision } from './types';

/** 주어진 시각에 해당 시간대가 UTC보다 몇 분 앞서는지 */
export function tzOffsetMin(d: Date, tz: string): number {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  });
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(d)) p[x.type] = x.value;
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUTC - d.getTime()) / 60000);
}

/** 벽시계 시각을 UTC 필드에 담은 Date (계산용) */
export function toLocal(d: Date, tz: string): Date {
  return new Date(d.getTime() + tzOffsetMin(d, tz) * 60000);
}
export function fromLocal(l: Date, tz: string): Date {
  const guess = new Date(l.getTime() - tzOffsetMin(l, tz) * 60000);
  return new Date(l.getTime() - tzOffsetMin(guess, tz) * 60000);
}
export function localDateStr(d: Date, tz: string): string {
  return toLocal(d, tz).toISOString().slice(0, 10);
}
export function addDays(dateStr: string, n: number): string {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** 사용자 시간대의 날짜+시:분 → 실제 시각 */
export function atLocal(dateStr: string, hhmm: string, tz: string): Date {
  return fromLocal(new Date(`${dateStr}T${hhmm}:00Z`), tz);
}

const KNUM: Record<string, number> = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6 };
const WEEKDAYS = '일월화수목금토';

export const SLOT_RE = /(아침|점심|저녁|자기\s*전|취침\s*전|자기전|잠자기\s*전|밤)(에)?/g;

export function normSlot(word: string, slots: Record<string, string>): string {
  const w = word.replace(/\s+/g, '');
  if (w === '아침' || w === '점심' || w === '저녁') return w;
  // 자기 전 / 취침 전 / 밤
  if ('자기 전' in slots) return '자기 전';
  return '저녁';
}

export interface TimeResult {
  at: Date;
  precision: Precision;
  /** 문장에 나온 시간대 단어들 (정규화) */
  slots: string[];
  /** 날짜 표현이 있었는지 */
  hasDay: boolean;
  /** 시간 표현을 지운 나머지 문장 (숫자 파싱용) */
  rest: string;
}

const PAST_CUE = /맞다|안\s*(썼|적었|적음|씀|쓴|적은)|먹었는데|먹었었|맞았는데|했는데|쟀는데/;

export function parseTime(text: string, ctx: ParseCtx, opts: { future?: boolean } = {}): TimeResult {
  const future = !!opts.future;
  const { now, tz } = ctx;
  let s = text;
  const L = toLocal(now, tz);
  const today = L.toISOString().slice(0, 10);
  const nowMin = L.getUTCHours() * 60 + L.getUTCMinutes();

  let relMin: number | null = null;
  let dayStr: string | null = null;
  let hm: { h: number; m: number; mer: string | null } | null = null;
  let nowWord = false;
  let agga = false;
  const slots: string[] = [];
  let slotE = false;

  const take = (re: RegExp, fn: (m: string[]) => void) => {
    s = s.replace(re, (...args) => { fn(args as string[]); return ' '; });
  };

  // 1. 상대 시간
  take(/(\d+|한|두|세|네)\s*시간\s*(?:(\d+)\s*분\s*)?(?:쯤|정도)?\s*전/, (m) => {
    relMin = (KNUM[m[1]] ?? +m[1]) * 60 + (m[2] ? +m[2] : 0);
  });
  if (relMin === null) take(/반\s*시간\s*(?:쯤|정도)?\s*전/, () => { relMin = 30; });
  if (relMin === null) take(/(\d+)\s*분\s*(?:쯤|정도)?\s*전/, (m) => { relMin = +m[1]; });

  // 2. 날짜 단어
  const setDay = (off: number) => { dayStr = addDays(today, off); };
  take(/그저께|그제|엊그제|엊그저께/, () => setDay(-2));
  if (!dayStr) take(/어젯밤/, () => { setDay(-1); slots.push(normSlot('밤', ctx.slots)); });
  if (!dayStr) take(/어제|어저께/, () => setDay(-1));
  if (!dayStr) take(/오늘/, () => setDay(0));
  if (!dayStr) take(/내일/, () => setDay(1));
  if (!dayStr) take(/모레/, () => setDay(2));
  if (!dayStr) take(/(\d+)\s*일\s*전/, (m) => setDay(-+m[1]));
  if (!dayStr) take(/(\d+)\s*일\s*(?:뒤|후)/, (m) => setDay(+m[1]));
  if (!dayStr) take(/(\d+|한|두|세)\s*주\s*(?:뒤|후)/, (m) => setDay((KNUM[m[1]] ?? +m[1]) * 7));
  if (!dayStr) {
    take(/(지난|저번|이번|다음)?\s*주?\s*([일월화수목금토])요일/, (m) => {
      const target = WEEKDAYS.indexOf(m[2]);
      const cur = L.getUTCDay();
      const which = m[1];
      if (which === '다음') {
        const startNext = 7 - ((cur + 6) % 7); // 다음 주 월요일까지
        setDay(startNext + ((target + 6) % 7));
      } else if (which === '지난' || which === '저번') {
        const monThis = -((cur + 6) % 7);
        setDay(monThis - 7 + ((target + 6) % 7));
      } else {
        // 기록: 가장 최근의 그 요일 / 예약: 다가오는 그 요일 (오늘 포함)
        setDay(future ? (target - cur + 7) % 7 : -((cur - target + 7) % 7));
      }
    });
  }
  if (!dayStr) {
    const md = (mo: number, d: number) => {
      if (mo < 1 || mo > 12 || d < 1 || d > 31) return;
      let y = L.getUTCFullYear();
      const pad = (n: number) => String(n).padStart(2, '0');
      let cand = `${y}-${pad(mo)}-${pad(d)}`;
      if (future) { if (cand < today) cand = `${y + 1}-${pad(mo)}-${pad(d)}`; }
      else if (cand > addDays(today, 1)) { y -= 1; cand = `${y}-${pad(mo)}-${pad(d)}`; }
      dayStr = cand;
    };
    take(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/, (m) => md(+m[1], +m[2]));
    if (!dayStr) take(/(?<![\d/.])(\d{1,2})\/(\d{1,2})(?![\d/])/, (m) => md(+m[1], +m[2]));
    // 예약에서 "30일"처럼 날짜만: 다가오는 그 날
    if (!dayStr && future) take(/(?<![\d월])(\d{1,2})\s*일(?!\s*(?:전|뒤|후|차|분|째|간|동안))/, (m) => {
      const d = +m[1];
      if (d < 1 || d > 31) return;
      const pad = (n: number) => String(n).padStart(2, '0');
      let y = L.getUTCFullYear(), mo = L.getUTCMonth() + 1;
      if (d < L.getUTCDate()) { mo += 1; if (mo > 12) { mo = 1; y += 1; } }
      dayStr = `${y}-${pad(mo)}-${pad(d)}`;
    });
  }

  // 3. 시각
  take(/(오전|오후|아침|저녁|밤|새벽|낮)?\s*(\d{1,2})\s*시(?!간)\s*(?:(\d{1,2})\s*분|(반))?\s*(?:쯤|경)?(?:에)?/, (m) => {
    const h = +m[2];
    if (h > 24) return;
    hm = { h, m: m[3] ? +m[3] : m[4] ? 30 : 0, mer: m[1] ?? null };
    if (m[1] === '아침' || m[1] === '저녁') slots.push(m[1]);
  });
  if (!hm) take(/(?<![\d:])(\d{1,2}):(\d{2})(?![\d:])/, (m) => {
    if (+m[1] < 24 && +m[2] < 60) hm = { h: +m[1], m: +m[2], mer: null };
  });

  // 4. 지금/아까
  take(/방금|지금\s|지금$|막\s/, () => { nowWord = true; });
  take(/아까/, () => { agga = true; });

  // 5. 시간대 단어 (지우지 않음)
  for (const m of s.matchAll(SLOT_RE)) {
    const n = normSlot(m[1], ctx.slots);
    if (!slots.includes(n)) slots.push(n);
    if (m[2]) slotE = true;
  }

  const day = dayStr ?? today;
  const isToday = day === today;
  const pastCue = PAST_CUE.test(text);
  let at: Date;
  let precision: Precision;

  if (relMin !== null) {
    at = new Date(now.getTime() - relMin * 60000);
    precision = 'approx';
  } else if (hm) {
    let { h } = hm as { h: number; m: number; mer: string | null };
    const { m, mer } = hm as { h: number; m: number; mer: string | null };
    if (mer === '오후' || mer === '저녁' || mer === '밤' || mer === '낮') {
      if (h < 12 && !(mer === '낮' && h >= 10)) h += 12;
    } else if (mer === '오전' || mer === '아침' || mer === '새벽') {
      if (h === 12) h = 0;
    } else if (future) {
      // 진료 시간: 1~7시는 오후로 본다
      if (h >= 1 && h <= 7) h += 12;
    } else if (h <= 12) {
      if (isToday) {
        const cands = h === 12 ? [12, 0] : [h + 12, h];
        const ok = cands.filter((c) => c * 60 + m <= nowMin + 10);
        h = ok.length ? Math.max(...ok) : (h >= 1 && h <= 6 ? h + 12 : h);
      } else if (h >= 1 && h <= 6) h += 12;
    }
    if (h === 24) h = 0;
    at = atLocal(day, `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`, tz);
    precision = 'exact';
  } else if (nowWord && isToday) {
    at = now; precision = 'now';
  } else if (agga && isToday) {
    at = new Date(now.getTime() - 60 * 60000); precision = 'approx';
  } else if (future) {
    at = atLocal(day, '09:00', tz); precision = 'day';
  } else if (slots.length && ctx.slots[slots[0]]) {
    const slotAt = atLocal(day, ctx.slots[slots[0]], tz);
    if (!isToday) { at = slotAt; precision = 'approx'; }
    else if (slotAt.getTime() > now.getTime()) { at = now; precision = 'now'; }
    else if (now.getTime() - slotAt.getTime() <= 3 * 3600000) { at = now; precision = 'now'; }
    else if (slotE || pastCue) { at = slotAt; precision = 'approx'; }
    else { at = now; precision = 'now'; }
  } else if (!isToday) {
    at = atLocal(day, '12:00', tz); precision = 'day';
  } else {
    at = now; precision = 'now';
  }

  return { at, precision, slots, hasDay: dayStr !== null, rest: s };
}
