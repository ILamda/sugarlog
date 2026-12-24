export interface EventRow {
  id: string;
  entry_id: string | null;
  type: string;
  occurred_at: string;
  local_date: string;
  time_precision: string;
  is_late: number;
  value_num: number | null;
  value_num2: number | null;
  unit: string | null;
  context: string | null;
  name: string | null;
  ref_id: string | null;
  ref_name?: string | null;
  slot: string | null;
  status: string | null;
  clause: string | null;
  classified_by: string;
  created_at: string;
  raw_text?: string | null;
}

export interface Rx {
  id: string;
  name: string;
  aliases: string[];
  kind: 'pill' | 'injection';
  start_date: string | null;
  total_units: number | null;
  unit_name: string;
  daily_plan: Record<string, number>;
  weekly_day: number | null;
  dose_mg: number | null;
  active: boolean;
}

export interface Settings {
  slots: Record<string, string>;
  checklist: { weight: boolean; glucose: boolean };
  notify: { graceMin: number; quietStart: string; quietEnd: string };
  glucoseTarget: { lo: number; hi: number };
  features: { period: boolean };
}

export const DEFAULT_SETTINGS: Settings = {
  slots: { 아침: '08:00', 점심: '12:30', 저녁: '19:00', '자기 전': '23:00' },
  checklist: { weight: true, glucose: false },
  notify: { graceMin: 120, quietStart: '23:00', quietEnd: '07:00' },
  glucoseTarget: { lo: 80, hi: 130 },
  features: { period: true },
};
export const SYMPTOM_CHOICES = ['메스꺼움', '구토', '짜증', '어지러움', '피로', '불안', '집중 저하', '두통', '복통', '변비', '설사', '식욕 저하', '폭식', '불면', '식은땀·떨림', '생리통'];
export const SLOT_ORDER = ['아침', '점심', '저녁', '자기 전'];

export type ResultItem =
  | { kind: 'saved'; event: EventRow; warnings: string[] }
  | { kind: 'confirm'; message: string; pending: Partial<EventRow>; label: string }
  | { kind: 'answer'; message: string };

export interface TrendsData {
  from: string; to: string;
  weight: { date: string; value: number; avg7: number }[];
  glucose: { at: string; date: string; value: number; group: 'fasting' | 'post' | 'other'; context: string | null }[];
  mood: { date: string; value: number; n: number }[];
  symptoms: { name: string; days: number; avg: number; max: number }[];
  injections: { at: string; date: string; name: string; dose: number | null; site: string | null }[];
  med: {
    days: { date: string; plan: number; taken: number; skipped: number; tracked: boolean }[];
    bySlot: { slot: string; taken: number; skipped: number; days: number }[];
  };
  food: { days: { date: string; snacks: number; sweets: number }[]; top: { name: string; n: number }[]; total: number };
  periods: { start: string; end: string; estimated: boolean }[];
  cycle: { count: number; avgCycle: number | null; avgLength: number | null; lastStart: string | null; nextExpected: string | null; recentGaps: number[] };
  together: { afterDays: number; afterWith: number; afterAvg: number | null; otherDays: number; otherWith: number; otherAvg: number | null } | null;
  target: { lo: number; hi: number };
  periodEnabled: boolean;
}

export const SHARE_SCOPES = ['weight', 'glucose', 'med', 'injection', 'food', 'symptom', 'mood', 'period'] as const;
export type ShareScope = (typeof SHARE_SCOPES)[number];
export const SCOPE_LABEL: Record<ShareScope, string> = { weight: '체중', glucose: '혈당', med: '복약', injection: '주사', food: '간식', symptom: '증상', mood: '기분', period: '생리주기' };
export const DEFAULT_SCOPES: Record<ShareScope, boolean> = { weight: true, glucose: true, med: true, injection: true, food: true, symptom: true, mood: false, period: false };
export interface ShareRow { id: string; days: number; scopes: Record<ShareScope, boolean>; expires_at: string; created_at: string }
export interface SummaryData { trends: TrendsData; scopes: Record<ShareScope, boolean>; days: number; generatedAt: string; prescriptions: { name: string; kind: string; plan: string }[] }

export interface LexRow { id: string; phrase: string; kind: 'pattern' | 'mood' | 'symptom'; item: string; base_value: number | null; source: string }

export interface InputResult { entryId: string; items: ResultItem[] }

export interface TodayData {
  date: string;
  meds: {
    rxId: string; rxName: string; unit: string; slot: string; plan: number;
    state: 'taken' | 'skipped' | 'covered' | 'none';
    bags: number | null; at: string | null; eventId: string | null;
  }[];
  injections: { rxId: string; name: string; state: 'done' | 'due' | 'overdue'; dueDate: string; eventId: string | null; at: string | null; dose: number | null }[];
  extras: { kind: 'weight' | 'glucose'; done: boolean; text: string | null }[];
  upcoming: { title: string; sub: string }[];
  yesterdayMissing: number;
  hasRx: boolean;
}

export const TYPE_LABEL: Record<string, string> = {
  weight: '체중', glucose: '혈당', blood_pressure: '혈압', med: '약', injection: '주사', mood: '기분', symptom: '증상', appointment: '예약', period: '생리', food: '먹은 것', note: '메모',
};

export function eventLabel(e: Partial<EventRow>): string {
  const n = (v: number | null | undefined) => (v == null ? '' : String(+(+v).toFixed(1)));
  switch (e.type) {
    case 'weight': return `체중 ${n(e.value_num)}kg`;
    case 'glucose': return `혈당 ${n(e.value_num)}mg/dL${e.context ? ` · ${e.context}` : ''}`;
    case 'blood_pressure': return `혈압 ${n(e.value_num)}/${n(e.value_num2)}${e.context ? ` · ${e.context}` : ''}`;
    case 'med': {
      const who = `${e.slot ?? ''} ${e.ref_name ?? e.name ?? '약'}`.trim();
      if (e.status === 'skipped') return `${who} 건너뜀`;
      return `${who} ${n(e.value_num ?? 1)}${e.unit ?? '봉지'}`;
    }
    case 'injection': {
      const nm = e.name ?? e.ref_name ?? '주사';
      if (e.status === 'skipped') return `${nm} 주사 건너뜀`;
      return `${nm}${nm.endsWith('주사') ? '' : ' 주사'}${e.value_num != null ? ` ${n(e.value_num)}mg` : ''}${e.context ? ` · ${e.context}` : ''}`;
    }
    case 'food':
      return `${e.context ?? '간식'} · ${e.name ?? ''}${e.value_num != null ? ` ${n(e.value_num)}${e.unit ?? ''}` : ''}`.trim();
    case 'appointment':
      return `예약 · ${e.name ?? '병원'}${e.context ? ` (${e.context})` : ''}`;
    case 'period':
      return e.status === 'end' ? '생리 끝' : e.status === 'flow' ? `생리 양 ${e.context ?? ''}`.trim() : `생리 시작${e.context ? ` · 양 ${e.context}` : ''}`;
    case 'mood': {
      const v = Math.round(e.value_num ?? 0);
      return `기분 ${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}`;
    }
    case 'symptom':
      return `${e.name === '기타' || !e.name ? `증상(${e.context ?? e.clause ?? '기타'})` : e.name} ${n(e.value_num)}/5`;
    default: return `메모 · ${e.context ?? e.clause ?? ''}`;
  }
}
