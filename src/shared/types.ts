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
}

export const DEFAULT_SETTINGS: Settings = {
  slots: { 아침: '08:00', 점심: '12:30', 저녁: '19:00', '자기 전': '23:00' },
  checklist: { weight: true, glucose: false },
  notify: { graceMin: 120, quietStart: '23:00', quietEnd: '07:00' },
};
export const SYMPTOM_CHOICES = ['메스꺼움', '구토', '짜증', '어지러움', '피로', '불안', '집중 저하', '두통', '복통', '변비', '설사', '식욕 저하', '폭식', '불면', '식은땀·떨림', '생리통'];
export const SLOT_ORDER = ['아침', '점심', '저녁', '자기 전'];

export type ResultItem =
  | { kind: 'saved'; event: EventRow; warnings: string[] }
  | { kind: 'confirm'; message: string; pending: Partial<EventRow>; label: string }
  | { kind: 'answer'; message: string };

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
  weight: '체중', glucose: '혈당', blood_pressure: '혈압', med: '약', injection: '주사', mood: '기분', symptom: '증상', note: '메모',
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
    case 'mood': {
      const v = Math.round(e.value_num ?? 0);
      return `기분 ${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}`;
    }
    case 'symptom':
      return `${e.name === '기타' || !e.name ? `증상(${e.context ?? e.clause ?? '기타'})` : e.name} ${n(e.value_num)}/5`;
    default: return `메모 · ${e.context ?? e.clause ?? ''}`;
  }
}
