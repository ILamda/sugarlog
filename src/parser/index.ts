import type { ItemType, ParseCtx, ParsedItem, RxLite } from './types';
import { parseTime, type TimeResult } from './time';
import { baseType, isQuery, patternOf, BP_RE, DRINK, INJ_WORD, PLACE, SNACK_WORD, SWEET } from './classify';
import { clamp, CRISIS, findFeelings, isGone, modifier, MODIFIER_WORDS } from './lexicon';
import { normalize, splitClauses } from './split';

export * from './types';
export { normalize, splitClauses } from './split';
export { classify, patternOf } from './classify';
export { SYMPTOM_ITEMS } from './lexicon';

const NUM = /(\d+(?:\.\d+)?)/;
const KNUM: Record<string, number> = { 한: 1, 두: 2, 세: 3, 네: 4, 반: 0.5 };
export const MOUNJARO_DOSES = [2.5, 5, 7.5, 10, 12.5, 15];

/** "안 썼어 / 안 적었어"는 약이 아니라 기록에 대한 말 */
const REC_NEG = /(깜빡하고\s*|까먹고\s*)?(안|못)\s*(썼|적었|적음|씀|쓴|적은|써|적어|쓰고|적고|남겼|기록)/g;
const SKIP = /(안|못)\s*(먹|챙|맞|복용|함|했)|깜빡|까먹|빼먹|거르|걸렀|거름|건너|스킵|패스|미뤘|미룸/;

function statusOf(clause: string): 'taken' | 'skipped' {
  const s = clause.replace(REC_NEG, ' ');
  return SKIP.test(s) ? 'skipped' : 'taken';
}

function matchRx(s: string, rxs: RxLite[], kind: 'pill' | 'injection'): RxLite | undefined {
  let best: RxLite | undefined;
  let bestLen = 0;
  for (const r of rxs) {
    if (r.kind !== kind) continue;
    for (const a of [r.name, ...r.aliases]) {
      if (a && a.length >= 2 && s.includes(a) && a.length > bestLen) { best = r; bestLen = a.length; }
    }
  }
  return best;
}

function base(type: ItemType, clause: string, t: TimeResult): ParsedItem {
  return { type, clause, occurredAt: t.at, precision: t.precision, warnings: [] };
}

function parseWeight(clause: string, t: TimeResult): ParsedItem {
  const it = base('weight', clause, t);
  const m = t.rest.match(/(\d+(?:\.\d+)?)\s*(kg|㎏|키로그램|킬로그램|키로|킬로)/) ?? t.rest.match(NUM);
  if (!m) return { ...it, type: 'note' };
  it.value = Math.round(+m[1] * 10) / 10;
  it.unit = 'kg';
  return it;
}

function parseGlucose(clause: string, t: TimeResult): ParsedItem {
  const it = base('glucose', clause, t);
  let s = t.rest;
  const post = s.match(/(식후|먹고|식사\s*후|밥\s*먹고)\s*(\d|한|두|세)\s*시간(\s*(후|뒤))?/);
  if (post) {
    it.context = `식후 ${KNUM[post[2]] ?? +post[2]}시간`;
    s = s.replace(post[0], ' ');
  } else if (/공복/.test(s)) it.context = '공복';
  else if (/식전/.test(s)) it.context = '식전';
  else if (/식후|먹고/.test(s)) it.context = '식후';
  else if (/자기\s*전|취침\s*전/.test(s)) it.context = '자기 전';
  const m = s.match(NUM);
  if (!m) return { ...it, type: 'note' };
  let v = +m[1];
  if (v < 35 && m[1].includes('.')) {
    v = Math.round(v * 18);
    it.warnings.push('mmol/L 값으로 보고 mg/dL로 바꿨어요');
  }
  it.value = Math.round(v);
  it.unit = 'mg/dL';
  return it;
}

function parseBP(clause: string, t: TimeResult): ParsedItem {
  const it = base('blood_pressure', clause, t);
  const m = clause.match(BP_RE);
  if (!m) return { ...it, type: 'note' };
  it.value = +m[1];
  it.value2 = +m[2];
  it.unit = 'mmHg';
  const p = clause.match(/맥박\s*(\d{2,3})/);
  if (p) it.context = `맥박 ${p[1]}`;
  return it;
}

function parseInjection(clause: string, t: TimeResult, ctx: ParseCtx): ParsedItem {
  const it = base('injection', clause, t);
  const rx = matchRx(clause, ctx.prescriptions, 'injection')
    ?? (ctx.prescriptions.filter((r) => r.kind === 'injection').length === 1
      ? ctx.prescriptions.find((r) => r.kind === 'injection') : undefined);
  const word = clause.match(INJ_WORD)?.[0];
  it.rxId = rx?.id;
  it.name = word && word !== '주사' ? word : rx?.name ?? '주사';
  it.status = statusOf(clause);
  const d = t.rest.match(/(\d+(?:\.\d+)?)\s*(mg|밀리그램|밀리|미리)/i) ?? t.rest.match(NUM);
  if (d) {
    const v = +d[1];
    if (d[2] || MOUNJARO_DOSES.includes(v)) { it.value = v; it.unit = 'mg'; }
  }
  if (it.value == null && rx?.doseMg) { it.value = rx.doseMg; it.unit = 'mg'; }
  if (it.value != null && it.name === '마운자로' && !MOUNJARO_DOSES.includes(it.value))
    it.warnings.push('마운자로 표준 용량이 아니에요. 맞는지 확인해 주세요');
  const side = clause.match(/왼쪽|왼|좌측|오른쪽|오른|우측/)?.[0];
  const part = clause.match(/배|복부|허벅지|팔|엉덩이/)?.[0];
  if (part) {
    const sideN = side ? (/왼|좌/.test(side) ? '왼쪽 ' : '오른쪽 ') : '';
    it.context = sideN + (part === '배' ? '복부' : part);
  }
  return it;
}

function parseMed(clause: string, t: TimeResult, ctx: ParseCtx): ParsedItem[] {
  const rx = matchRx(clause, ctx.prescriptions, 'pill');
  const status = statusOf(clause);
  const c = t.rest.match(/(\d+(?:\.\d+)?|한|두|세|네|반)\s*(봉지|봉|포|개|알|정)/);
  const count = c ? (KNUM[c[1]] ?? +c[1]) : undefined;
  const slots: (string | undefined)[] = t.slots.length ? t.slots : [undefined];
  return slots.map((slot, i) => {
    const it = base('med', clause, t);
    it.rxId = rx?.id;
    it.slot = slot;
    it.status = status;
    if (status === 'taken' && count != null) it.value = count;
    // 여러 시간대를 한꺼번에 쓰면 각 시간대의 기본 시각으로
    if (i > 0 || (slots.length > 1 && slot && ctx.slots[slot])) {
      const multi = parseTime(clause.replace(t.slots.filter((x) => x !== slot).join('|') ? new RegExp(t.slots.filter((x) => x !== slot).map(esc).join('|'), 'g') : /$^/, ' '), ctx);
      it.occurredAt = multi.at;
      it.precision = multi.precision;
    }
    return it;
  });
}

/** 사전에 넣을 짧은 표현: 수식어·시간 표현을 뺀 나머지 */
export function phraseOf(clause: string, ctx: ParseCtx): string {
  return parseTime(clause, ctx).rest
    .replace(/아침|점심|저녁|밤|새벽/g, ' ')
    .replace(MODIFIER_WORDS, ' ').replace(/[.!~…ㅠㅜ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseFeelings(clause: string, t: TimeResult, ctx: ParseCtx, forced?: 'mood' | 'symptom', polarity?: 1 | -1): ParsedItem[] {
  const m = modifier(clause);
  const crisis = CRISIS.test(clause);
  let found = findFeelings(clause, ctx.lexicon);
  if (forced) found = found.filter((f) => f.kind === forced);
  if (!found.length) {
    if (forced === 'mood' || crisis) found = [{ kind: 'mood', item: '기분', base: polarity ? polarity * 2 : 0 }];
    else found = [{ kind: 'symptom', item: '기타', base: 3 }];
  }
  return found.map((f) => {
    const it = base(f.kind, clause, t);
    it.crisis = crisis;
    if (f.kind === 'mood') {
      const sign = Math.sign(f.base);
      let v = f.base + sign * m;
      if (sign && Math.sign(v) !== sign) v = sign; // 수식어 때문에 부호가 뒤집히지 않게
      it.value = crisis ? -5 : clamp(v, -5, 5);
      it.name = '기분';
    } else {
      it.name = f.item;
      it.value = isGone(clause) ? 0 : clamp(f.base + m, 1, 5);
      if (f.item === '기타') it.context = phraseOf(clause, ctx) || clause;
    }
    return it;
  });
}

function parseAppointment(clause: string, ctx: ParseCtx): ParsedItem {
  const t = parseTime(clause, ctx, { future: true });
  const it = base('appointment', clause, t);
  it.name = clause.match(PLACE)?.[0] ?? '병원';
  const memo = t.rest.replace(PLACE, ' ').replace(/예약(함|했음|했어|해둠|잡음|잡았어|있음|있어)?|에\s|오전|오후/g, ' ').replace(/\s+/g, ' ').trim();
  if (memo.length >= 2) it.context = memo;
  if (t.at.getTime() < ctx.now.getTime() - 3600000) it.warnings.push('이미 지난 시각이에요. 날짜를 확인해 주세요');
  return it;
}

function parsePeriod(clause: string, t: TimeResult): ParsedItem[] {
  const it = base('period', clause, t);
  it.name = '생리';
  if (t.precision === 'now') it.precision = 'day';
  const flow = /양(이|은|도)?\s*(너무\s*|엄청\s*|진짜\s*|좀\s*)?많|콸콸|쏟아/.test(clause) ? '많음'
    : /양(이|은|도)?\s*(너무\s*|좀\s*)?(적|줄)|조금\s*나/.test(clause) ? '적음'
    : /비침|비쳐|묻어|갈색/.test(clause) ? '비침'
    : /양(이|은|도)?\s*보통/.test(clause) ? '보통' : undefined;
  it.context = flow;
  const nth = clause.match(/(\d+)\s*일\s*(차|째)/);
  if (/끝|멈췄|멈춤|멎/.test(clause)) it.status = 'end';
  else if (nth) {
    // "생리 3일차" → 시작일은 이틀 전
    it.status = 'start';
    it.value = +nth[1];
    it.occurredAt = new Date(t.at.getTime() - (+nth[1] - 1) * 86400000);
  } else if (flow && !/시작|터졌|터짐/.test(clause)) it.status = 'flow';
  else it.status = 'start';
  return [it];
}

const MEAL_ONLY = /^(아침|점심|저녁|밥|식사|끼니)?(밥|식사)?$/;

function parseFood(clause: string, t: TimeResult): ParsedItem {
  const it = base('food', clause, t);
  let s = t.rest;
  const c = s.match(/(\d+(?:\.\d+)?|한|두|세|네|반)\s*(개|조각|봉지|봉|잔|컵|캔|병|쪽|입|숟갈|스푼|줄|판|그릇|공기|알|장)/);
  if (c) { it.value = KNUM[c[1]] ?? +c[1]; it.unit = c[2]; s = s.replace(c[0], ' '); }
  const what = s
    .replace(/(먹었(는데|어요|어|음|다|네)?|먹음|먹고|먹은|먹는\s*중|흡입(함|했어|했음)?|마셨(어요|어|음|다)?|마심|마시고|마신|드심|들이켰(어|음)?|때웠(어|음)?|때움)/g, ' ')
    .replace(/(간식|야식|디저트|후식|군것질|주전부리)(으로|로|은|는|이|을|를)?/g, ' ')
    .replace(/(아침|점심|저녁)(으로|에|은|는|을|를)?(?=\s|$)/g, ' ')
    .replace(/방금|아까|또|좀|조금|많이|너무|그냥|하나|함$/g, ' ')
    .replace(/[.!~…ㅠㅜㅋㅎ]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/(을|를|이랑|랑|도|만)$/, '');
  const meal = !what || MEAL_ONLY.test(what.replace(/\s/g, ''));
  it.context = /야식/.test(clause) ? '야식' : SNACK_WORD.test(clause) ? '간식' : meal ? '식사' : DRINK.test(clause) ? '음료' : t.slots.length && !SWEET.test(clause) ? '식사' : '간식';
  it.name = meal && it.context === '식사' ? (t.slots[0] ?? '식사') : what || it.context;
  if (SWEET.test(clause)) it.status = 'sweet';
  return it;
}

function esc(s: string) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s*'); }

/** 절 하나를 특정 종류로 해석 (type 생략 시 규칙으로 분류) */
export function parseClause(clause: string, ctx: ParseCtx, forced?: ItemType, polarity?: 1 | -1): ParsedItem[] {
  const t = parseTime(clause, ctx);
  if (!forced && isQuery(clause) && !CRISIS.test(clause)) {
    const it = base('query', clause, t);
    it.queryOf = baseType(clause, ctx);
    it.slot = t.slots[0];
    return [it];
  }
  const type = forced ?? baseType(clause, ctx);
  const items = parseTyped(type, clause, t, ctx, !!forced, polarity);
  const learned = !forced && ctx.lexicon?.some((l) => l.kind === 'pattern' && l.phrase === patternOf(clause));
  for (const it of items) it.by = learned ? 'learned' : 'rule';
  return items;
}

function parseTyped(type: ItemType, clause: string, t: TimeResult, ctx: ParseCtx, forced: boolean, polarity?: 1 | -1): ParsedItem[] {
  switch (type) {
    case 'food': return [parseFood(clause, t)];
    case 'appointment': return [parseAppointment(clause, ctx)];
    case 'period': return parsePeriod(clause, t);
    case 'mood': return parseFeelings(clause, t, ctx, forced ? 'mood' : undefined, polarity);
    case 'symptom': return parseFeelings(clause, t, ctx, forced ? 'symptom' : undefined);
    case 'weight': return [parseWeight(clause, t)];
    case 'glucose': return [parseGlucose(clause, t)];
    case 'blood_pressure': return [parseBP(clause, t)];
    case 'injection': return [parseInjection(clause, t, ctx)];
    case 'med': return parseMed(clause, t, ctx);
    default: return [{ ...base('note', clause, t), context: clause }];
  }
}

export function parseInput(text: string, ctx: ParseCtx): ParsedItem[] {
  const clauses = splitClauses(normalize(text), ctx);
  return clauses.flatMap((c) => {
    const items = parseClause(c, ctx);
    // "쿠키 먹고 혈당 180": 혈당(식후) 한 건 + 먹은 것 한 건. 끼니 이름만 있으면 혈당만.
    const m = items.length === 1 && items[0].type === 'glucose' ? c.match(/^(.+?)\s*먹고(?:\s*나서)?\s/) : null;
    if (m) {
      const [food] = parseClause(`${m[1]} 먹음`, ctx);
      if (food.type === 'food' && food.context !== '식사') return [food, ...items];
    }
    return items;
  });
}
