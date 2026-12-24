import type { ItemType, LexEntry, RxLite } from './types';
import { CRISIS, findFeelings } from './lexicon';

export interface Cx { prescriptions: RxLite[]; lexicon?: LexEntry[] }

/** 숫자를 #으로 바꾼 문장 틀. 배운 표현을 찾는 열쇠 */
export function patternOf(s: string): string {
  return s.replace(/\d+(?:\.\d+)?/g, '#').replace(/\s+/g, ' ').trim();
}
const TYPES: ItemType[] = ['weight', 'glucose', 'blood_pressure', 'med', 'injection', 'mood', 'symptom', 'note'];

export const MED_NOUN = /(?<![예계절요제규공])약(?![간속국혼관])|봉지|(?:\d|한|두|세|네)\s*봉(?!투)|\d\s*포(?!기)/;
const MED_VERB = /먹|복용|챙겼|챙김|챙겨|삼켰|털어|깜빡|빼먹|거르|걸렀|거름|건너|스킵|패스|안\s*함|못\s*함/;
const SLOT_WORD = /아침|점심|저녁|자기\s*전|취침\s*전|밤/;
export const INJ_WORD = /마운자로|위고비|오젬픽|삭센다|트루리시티|주사/;
/** 아직 안 한 일(계획·다짐)은 기록으로 치지 않는다 */
const INTENT = /(먹|맞|챙기|해|재|사)(어|아)?야\s*(하|되|돼|함|됨|지|겠)|먹을|맞을|할\s*예정|하려고|먹으려|맞으려|사야|받아야|타야/;
const QUERY = /[?？]\s*$|(먹었나|먹었던가|먹었나요|먹었니|먹었지|맞았나|맞았던가|맞았지|했나|했던가|쟀나|쟀던가)\s*[.?？]*$/;
const WEIGHT_DELTA = /빠졌|빠짐|빠진|늘었|늘음|쪘|찜|줄었|감량|증량/;

export const WEIGHT_KW = /몸무게|체중/;
export const WEIGHT_UNIT = /\d\s*(kg|㎏|키로|킬로)/;
export const GLU_KW = /혈당|공복|식후|식전|mg\s*\/?\s*dl|당\s*수치/;
export const BP_RE = /(?<!\d)(\d{2,3})\s*\/\s*(\d{2,3})(?!\d)/;

function hasAlias(s: string, rxs: RxLite[], kind: 'pill' | 'injection'): boolean {
  return rxs.some((r) => r.kind === kind && [r.name, ...r.aliases].some((a) => a && a.length >= 2 && s.includes(a)));
}

/** 질문 여부를 무시한 기본 분류 */
export function baseType(s: string, cx: Cx): ItemType {
  const rxs = cx.prescriptions;
  const learned = cx.lexicon?.find((l) => l.kind === 'pattern' && l.phrase === patternOf(s));
  if (learned && TYPES.includes(learned.item as ItemType)) return learned.item as ItemType;
  const hasDigit = /\d/.test(s);
  const bp = s.match(BP_RE);
  if (bp && (/혈압/.test(s) || (+bp[1] >= 70 && +bp[1] <= 260 && +bp[2] >= 30 && +bp[2] <= 160))) return 'blood_pressure';
  if (GLU_KW.test(s) && hasDigit) return 'glucose';
  if ((WEIGHT_KW.test(s) && hasDigit) || WEIGHT_UNIT.test(s)) return WEIGHT_DELTA.test(s) ? 'note' : 'weight';
  if (INJ_WORD.test(s) || hasAlias(s, rxs, 'injection')) return INTENT.test(s) ? 'note' : 'injection';
  const medNoun = MED_NOUN.test(s) || hasAlias(s, rxs, 'pill');
  if (medNoun && (MED_VERB.test(s) || SLOT_WORD.test(s))) return INTENT.test(s) ? 'note' : 'med';
  if (CRISIS.test(s)) return 'mood';
  const f = findFeelings(s, cx.lexicon);
  if (f.length) return f.some((x) => x.kind === 'symptom') ? 'symptom' : 'mood';
  return 'note';
}

export function isQuery(s: string): boolean {
  return QUERY.test(s.trim());
}

export function classify(s: string, cx: Cx): ItemType {
  if (isQuery(s)) return 'query';
  return baseType(s, cx);
}
