import type { EventRow } from '../shared/types';

const WD = '일월화수목금토';
const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function dayLabel(dateStr: string, long = false): string {
  const today = ymd(new Date());
  const y = new Date(); y.setDate(y.getDate() - 1);
  const [yy, mm, dd] = dateStr.split('-').map(Number);
  const d = new Date(yy, mm - 1, dd);
  const full = `${mm}월 ${dd}일 ${WD[d.getDay()]}요일`;
  if (dateStr === today) return long ? `오늘 · ${full}` : '오늘';
  if (dateStr === ymd(y)) return long ? `어제 · ${full}` : '어제';
  return long ? full : `${mm}/${dd}(${WD[d.getDay()]})`;
}

export function hm(iso: string): string {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function whenLabel(e: Pick<EventRow, 'occurred_at' | 'time_precision'>): string {
  const day = dayLabel(ymd(new Date(e.occurred_at)));
  if (e.time_precision === 'day') return day;
  return `${day} ${hm(e.occurred_at)}${e.time_precision === 'approx' ? '쯤' : ''}`;
}

export function toInputValue(iso: string): string {
  const d = new Date(iso);
  return `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
