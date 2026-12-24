import type { ItemType, LexEntry, RxLite } from './types';
import { CRISIS, findFeelings } from './lexicon';

export interface Cx { prescriptions: RxLite[]; lexicon?: LexEntry[] }

/** 숫자를 #으로 바꾼 문장 틀. 배운 표현을 찾는 열쇠 */
export function patternOf(s: string): string {
  return s.replace(/\d+(?:\.\d+)?/g, '#').replace(/\s+/g, ' ').trim();
}
const TYPES: ItemType[] = ['weight', 'glucose', 'blood_pressure', 'med', 'injection', 'mood', 'symptom', 'appointment', 'period', 'food', 'note'];

/** 먹은 것 기록 */
export const SNACK_WORD = /간식|야식|디저트|군것질|후식|주전부리/;
export const SWEET = /과자|쿠키|초콜릿|초코|사탕|캔디|젤리|케이크|케익|빵|도넛|도너츠|아이스크림|빙수|떡(?!볶이|국|갈비|만두)|마카롱|탕후루|와플|붕어빵|호떡|약과|크로플|타르트|푸딩|츄러스|꿀(?!렁|잼|꿀)|시럽|콜라|사이다|주스|쥬스|라떼|라테|믹스커피|버블티|밀크티|에이드|스무디|프라푸치노|요거트|요구르트|음료수|탄산|핫초코|코코아|달달|단\s*거|단것|당\s*충전/;
export const DRINK = /마셨|마심|마시고|마신|콜라|사이다|주스|쥬스|라떼|라테|커피|버블티|밀크티|에이드|스무디|음료|우유|두유|차\s*한\s*잔/;
const ATE = /먹었|먹음|먹고|먹은|먹는\s*중|먹었음|흡입|마셨|마심|마시고|마신|드심|들이켰|때웠|때움/;

export const PLACE = /[가-힣]*(?:내과|외과|안과|치과|피부과|정신과|의학과|산부인과|이비인후과|비뇨기과|신경과|소아과|한의원|병원|의원|클리닉|보건소|검진센터)/;
const APPT_WORD = /예약|진료|외래|검진|검사|상담/;
const FUTURE_DAY = /내일|모레|글피|다음\s*주|다음\s*달|이번\s*주|\d+\s*(일|주)\s*(뒤|후)|\d{1,2}\s*월\s*\d{1,2}\s*일|(?<![\d/.])\d{1,2}\/\d{1,2}(?![\d/])|[일월화수목금토]요일|(?<!\d)\d{1,2}\s*일(?!\s*(전|차|분|째|간|동안))/;
const WENT = /다녀|갔다|갔음|갔어|갔는데|했음|했어|받았|받고\s*옴|취소|어제|그저께|그제|지난/;

/** 앞으로의 병원 일정인가 */
export function isAppointment(s: string): boolean {
  if (WENT.test(s)) return false;
  const place = PLACE.test(s), word = APPT_WORD.test(s);
  if (/예약/.test(s) && (place || FUTURE_DAY.test(s))) return true;
  return (place || word) && FUTURE_DAY.test(s) && (place || /진료|외래|검진/.test(s));
}

export const PERIOD_WORD = /생리(?!통)|월경(?!통)|그날\s*(시작|끝)|마법\s*(시작|끝|걸)/;

export const MED_NOUN = /(?<![예계절요제규공])약(?![간속국혼관과밥])|봉지|(?:\d|한|두|세|네)\s*봉(?!투)|\d\s*포(?!기)/;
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
  if (isAppointment(s)) return 'appointment';
  const hasDigit = /\d/.test(s);
  const bp = s.match(BP_RE);
  if (bp && (/혈압/.test(s) || (+bp[1] >= 70 && +bp[1] <= 260 && +bp[2] >= 30 && +bp[2] <= 160))) return 'blood_pressure';
  if (GLU_KW.test(s) && hasDigit) return 'glucose';
  if ((WEIGHT_KW.test(s) && hasDigit) || WEIGHT_UNIT.test(s)) return WEIGHT_DELTA.test(s) ? 'note' : 'weight';
  if (INJ_WORD.test(s) || hasAlias(s, rxs, 'injection')) return INTENT.test(s) ? 'note' : 'injection';
  const medNoun = MED_NOUN.test(s) || hasAlias(s, rxs, 'pill');
  if (medNoun && (MED_VERB.test(s) || SLOT_WORD.test(s))) return INTENT.test(s) ? 'note' : 'med';
  if (PERIOD_WORD.test(s) && !/생리\s*(대|컵|용품|휴가)/.test(s)) return /(할|올|시작할)\s*(때|것|거|듯)|예정|언제/.test(s) ? 'note' : 'period';
  if (CRISIS.test(s)) return 'mood';
  const f = findFeelings(s, cx.lexicon);
  if (f.length) return f.some((x) => x.kind === 'symptom') ? 'symptom' : 'mood';
  if (!INTENT.test(s) && !/(안|못)\s*(먹|마)/.test(s) && (SNACK_WORD.test(s) || ATE.test(s) || (SWEET.test(s) && s.replace(/\s/g, '').length <= 14))) return 'food';
  return 'note';
}

export function isQuery(s: string): boolean {
  return QUERY.test(s.trim());
}

export function classify(s: string, cx: Cx): ItemType {
  if (isQuery(s)) return 'query';
  return baseType(s, cx);
}
