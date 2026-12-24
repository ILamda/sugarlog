export type Precision = 'now' | 'exact' | 'approx' | 'day';
export type ItemType = 'weight' | 'glucose' | 'blood_pressure' | 'med' | 'injection' | 'note' | 'query';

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
  status?: 'taken' | 'skipped';
  rxId?: string;
  /** query일 때 무엇에 대한 질문인지 */
  queryOf?: ItemType;
  warnings: string[];
}
