import type { LexEntry } from './types';

export interface Feeling { kind: 'mood' | 'symptom'; item: string; base: number }

/** 기본 사전. 순서가 앞일수록 먼저 맞춰 본다. */
const BASE: { re: RegExp; kind: 'mood' | 'symptom'; item: string; base: number }[] = [
  // 기분 (−5 ~ +5)
  { re: /우울|울적|슬프|슬픔|슬퍼|눈물|울었|울고\s*싶/, kind: 'mood', item: '기분', base: -3 },
  { re: /(기분|컨디션)(이|은|도)?\s*(너무\s*|진짜\s*|좀\s*|약간\s*)?(안\s*좋|별로|나쁘|나쁨|꿀꿀|다운|저조|엉망|최악)|꿀꿀|힘들|힘듦|힘드|괴롭|서럽|속상|허무/, kind: 'mood', item: '기분', base: -2 },
  { re: /(기분|컨디션)(이|은|도)?\s*(너무\s*|진짜\s*|좀\s*|약간\s*)?(좋|괜찮|최고|상쾌)|행복|신나|신남|뿌듯|개운|상쾌|즐겁|즐거/, kind: 'mood', item: '기분', base: 2 },
  // 증상·상태 (0 ~ 5)
  { re: /토했|토함|토할|구토/, kind: 'symptom', item: '구토', base: 4 },
  { re: /울렁|메스꺼|메슥|미식|속(이)?\s*안\s*좋|구역질|체한|체했|더부룩|느글/, kind: 'symptom', item: '메스꺼움', base: 3 },
  { re: /짜증|예민|화남|화나|화가|열받|빡치|빡침|신경질/, kind: 'symptom', item: '짜증', base: 3 },
  { re: /어지러|어지럽|현기증|핑\s*돌/, kind: 'symptom', item: '어지러움', base: 3 },
  { re: /피곤|기운(이)?\s*없|무기력|지침|지쳤|지친|졸림|졸려|나른|녹초/, kind: 'symptom', item: '피로', base: 3 },
  { re: /불안|초조|두근|안절부절/, kind: 'symptom', item: '불안', base: 3 },
  { re: /집중(이)?\s*(안|못)|멍함|멍해|멍하|멍때|산만/, kind: 'symptom', item: '집중 저하', base: 3 },
  { re: /두통|머리(가)?\s*(아프|아픔|아파|지끈|띵)/, kind: 'symptom', item: '두통', base: 3 },
  { re: /생리통/, kind: 'symptom', item: '생리통', base: 3 },
  { re: /복통|배(가)?\s*(아프|아픔|아파)|속\s*쓰|속쓰/, kind: 'symptom', item: '복통', base: 3 },
  { re: /변비/, kind: 'symptom', item: '변비', base: 3 },
  { re: /설사/, kind: 'symptom', item: '설사', base: 3 },
  { re: /식욕(이)?\s*없|입맛(이)?\s*없|밥맛(이)?\s*없/, kind: 'symptom', item: '식욕 저하', base: 3 },
  { re: /폭식|과식/, kind: 'symptom', item: '폭식', base: 3 },
  { re: /잠(이|을)?\s*(안|못)|못\s*잤|불면|잠\s*설쳤|뒤척/, kind: 'symptom', item: '불면', base: 3 },
  { re: /식은땀|손(이)?\s*떨/, kind: 'symptom', item: '식은땀·떨림', base: 3 },
];

export const SYMPTOM_ITEMS = [...new Set(BASE.filter((b) => b.kind === 'symptom').map((b) => b.item))];

const squash = (s: string) => s.replace(/\s+/g, '');

export function findFeelings(s: string, personal: LexEntry[] = []): Feeling[] {
  const out: Feeling[] = [];
  const add = (f: Feeling) => { if (!out.some((x) => x.kind === f.kind && x.item === f.item)) out.push(f); };
  const sq = squash(s);
  for (const p of personal) {
    if (p.kind !== 'mood' && p.kind !== 'symptom') continue;
    if (p.phrase && sq.includes(squash(p.phrase))) add({ kind: p.kind, item: p.kind === 'mood' ? '기분' : p.item, base: p.base ?? (p.kind === 'mood' ? -2 : 3) });
  }
  for (const b of BASE) if (b.re.test(s)) add({ kind: b.kind, item: b.item, base: b.base });
  return out;
}

/** 강도 수식어: 약간 −1, 너무 +1, 죽겠다 +2 */
export function modifier(s: string): number {
  let m = 0;
  if (/약간|좀\s|좀$|살짝|조금|쪼금|덜\s|나아/.test(s)) m -= 1;
  if (/많이|너무|엄청|진짜|되게|완전|심하|심해|심함|심각|매우|굉장|계속/.test(s)) m += 1;
  if (/죽겠|죽을|최악|미치겠|미칠|돌아버/.test(s)) m += 2;
  return m;
}

const GONE = /없(음|어|다|네|었)|사라졌|나았|괜찮아졌|멈췄|가라앉/;
export const isGone = (s: string) => GONE.test(s);

export const MODIFIER_WORDS = /약간|좀|살짝|조금|쪼금|많이|너무|엄청|진짜|되게|완전|매우|굉장히?|계속/g;

/** 위기 표현 (관용구 "~해 죽겠다"는 제외) */
export const CRISIS = /죽고\s*싶|자살|자해|살기\s*싫|사라지고\s*싶|죽어\s*버리고|죽어버리고/;

export function clamp(v: number, lo: number, hi: number) { return Math.min(hi, Math.max(lo, v)); }
