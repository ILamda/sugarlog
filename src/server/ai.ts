/**
 * AI는 "이 문장 조각이 어떤 종류인가"만 답한다.
 * 숫자·단위·시간·강도 계산과 저장은 전부 서버 규칙이 한다.
 */
export const AI_LABELS = ['weight', 'glucose', 'blood_pressure', 'medication', 'injection', 'mood_negative', 'mood_positive', 'symptom', 'food', 'note'] as const;
export type AiLabel = (typeof AI_LABELS)[number];
export interface AiResult { type: AiLabel; conf: number }

export const DEFAULT_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
export const AI_DAILY_LIMIT = 40;
export const AI_MIN_CONF = 0.6;

const SYSTEM = `너는 한국어 건강 기록 문장을 분류하는 분류기다. 각 문장 조각에 대해 아래 목록 중 정확히 하나의 종류만 고른다.
- weight: 체중 수치
- glucose: 혈당 수치
- blood_pressure: 혈압 수치
- medication: 약을 먹었다/안 먹었다/건너뛰었다
- injection: 주사를 맞았다/안 맞았다
- mood_negative: 부정적인 기분·감정 (우울, 슬픔, 짜증 아닌 전반적 기분 저하)
- mood_positive: 긍정적인 기분·감정
- symptom: 몸이나 마음의 증상·상태 (메스꺼움, 통증, 피로, 불안, 짜증, 식욕, 수면 문제 등)
- food: 무언가를 먹었다/마셨다 (간식, 음료, 식사)
- note: 위 어느 것도 아니거나, 앞으로 할 일·계획·질문·일반 메모
수치를 해석하거나 설명하지 말고, 아래 JSON 형식으로만 답한다. 다른 글은 쓰지 않는다.
{"labels":[{"i":0,"type":"symptom","conf":0.9}]}
conf는 0과 1 사이의 확신도다.`;

export function parseAiResponse(raw: unknown, n: number): (AiResult | null)[] {
  const out: (AiResult | null)[] = Array(n).fill(null);
  let obj: any = raw;
  if (typeof raw === 'string') {
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) return out;
    try { obj = JSON.parse(m[0]); } catch { return out; }
  }
  if (!obj || !Array.isArray(obj.labels)) return out;
  for (const l of obj.labels) {
    const i = Number(l?.i);
    if (!Number.isInteger(i) || i < 0 || i >= n) continue;
    if (!AI_LABELS.includes(l.type)) continue; // 목록 밖 값은 버림
    const conf = typeof l.conf === 'number' && l.conf >= 0 && l.conf <= 1 ? l.conf : 0.5;
    out[i] = { type: l.type, conf };
  }
  return out;
}

export interface AiEnv { AI?: { run: (model: string, input: unknown) => Promise<any> }; AI_MODEL?: string }

/** 실패하면 전부 null (= 메모로 남김). 기록을 잃지 않는 것이 우선. */
export async function classifyWithAI(env: AiEnv, clauses: string[]): Promise<(AiResult | null)[]> {
  if (!env.AI || !clauses.length) return Array(clauses.length).fill(null);
  try {
    const res = await env.AI.run(env.AI_MODEL || DEFAULT_MODEL, {
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: JSON.stringify({ clauses: clauses.map((c) => c.slice(0, 120)) }) },
      ],
      max_tokens: 60 + clauses.length * 30,
      temperature: 0,
    });
    return parseAiResponse(res?.response ?? res, clauses.length);
  } catch (e) {
    console.error('AI 분류 실패', e);
    return Array(clauses.length).fill(null);
  }
}
