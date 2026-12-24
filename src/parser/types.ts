export type Precision = 'now' | 'exact' | 'approx' | 'day';
export type ItemType = 'weight' | 'glucose' | 'blood_pressure' | 'med' | 'injection' | 'mood' | 'symptom' | 'appointment' | 'period' | 'food' | 'note' | 'query';

/** 개인 사전 항목 */
export interface LexEntry { phrase: string; kind: 'pattern' | 'mood' | 'symptom'; item: string; base?: number | null }

export interface RxLite {
  id: string;
  name: string;
  aliases: string[];
  kind: 'pill' | 'injection';
  doseMg?: number | null;
}

export interface ParseCtx {
  now: Date;
  tz: string;
  /** 시간대 기본 시각: { "아침": "08:00", ... } */
  slots: Record<string, string>;
  prescriptions: RxLite[];
  /** 개인 표현 사전 (없어도 됨) */
  lexicon?: LexEntry[];
}

export interface ParsedItem {
  type: ItemType;
  clause: string;
  occurredAt: Date;
  precision: Precision;
  value?: number;
  value2?: number;
  unit?: string;
  context?: string;
  name?: string;
  slot?: string;
  status?: 'taken' | 'skipped' | 'start' | 'end' | 'flow' | 'sweet';
  rxId?: string;
  /** query일 때 무엇에 대한 질문인지 */
  queryOf?: ItemType;
  /** rule(규칙) | ai | learned(배운 표현) */
  by?: 'rule' | 'ai' | 'learned';
  /** 위기 표현이 있었는지 */
  crisis?: boolean;
  warnings: string[];
}
