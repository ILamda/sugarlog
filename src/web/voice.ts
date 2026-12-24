import type { InputResult, Settings, TodayData } from '../shared/types';

const toMin = (hhmm: string | undefined) => { const [h, m] = (hhmm ?? '').split(':').map(Number); return isNaN(h) ? null : h * 60 + (m || 0); };

/** 입력칸 위에 건네는 한마디. 챙길 것이 남아 있으면 그걸 먼저 묻는다. */
export function greeting(today: TodayData | null, slots: Settings['slots'], now: Date): string {
  const min = now.getHours() * 60 + now.getMinutes();
  const h = now.getHours();
  if (today) {
    // 기준 시각이 지났는데 아직 안 적힌 약 (가장 최근 시간대)
    const waiting = today.meds.filter((m) => m.state === 'none' && (toMin(slots[m.slot]) ?? 9999) <= min);
    const last = waiting[waiting.length - 1];
    if (last) return `${last.slot} 약은 챙겼어요?`;
    if (today.injections.some((i) => i.state === 'overdue')) return '주사 맞는 날이 지났어요. 맞았으면 알려 주세요.';
    if (today.injections.some((i) => i.state === 'due')) return '오늘은 주사 맞는 날이에요. 컨디션은 어때요?';
    const hasList = today.meds.length + today.injections.length > 0;
    const allDone = hasList && today.meds.every((m) => m.state !== 'none') && today.injections.every((i) => i.state === 'done');
    if (allDone && h >= 18) return '오늘 챙길 건 다 했어요. 하루 어땠어요?';
  }
  if (h >= 5 && h < 11) return '좋은 아침이에요. 잘 잤어요?';
  if (h >= 11 && h < 14) return '점심은 챙겼어요?';
  if (h >= 14 && h < 18) return '오후는 어떻게 보내고 있어요?';
  if (h >= 18 && h < 22) return '오늘 하루 어땠어요?';
  return '늦은 시간이네요. 오늘은 어땠어요?';
}

/** 적은 내용에 대한 짧은 대답 */
export function reply(r: InputResult): string | null {
  const saved = r.items.flatMap((x) => (x.kind === 'saved' ? [x.event] : []));
  if (!saved.length || r.items.some((x) => x.kind === 'answer')) return null;
  const has = (f: (e: (typeof saved)[number]) => boolean) => saved.some(f);
  if (has((e) => e.type === 'mood' && (e.value_num ?? 0) <= -2)) return '그랬군요, 힘들었겠어요. 적어 둘게요.';
  if (has((e) => e.type === 'symptom' && (e.value_num ?? 0) >= 3)) return '몸이 많이 안 좋았군요. 적어 뒀어요, 무리하지 말아요.';
  if (has((e) => e.type === 'symptom' && (e.value_num ?? 0) > 0)) return '몸이 좀 불편했군요. 적어 뒀어요.';
  if (has((e) => e.type === 'symptom')) return '괜찮아졌다니 다행이에요. 적어 뒀어요.';
  if (has((e) => !!e.is_late)) return '뒤늦게라도 알려 줘서 고마워요. 적어 뒀어요.';
  if (has((e) => e.type === 'mood' && (e.value_num ?? 0) >= 2)) return '기분 좋은 날이네요. 적어 뒀어요.';
  if (has((e) => (e.type === 'med' || e.type === 'injection') && e.status === 'taken')) return '잘 챙겼어요. 적어 뒀어요.';
  if (has((e) => e.type === 'med' && e.status === 'skipped')) return '알겠어요. 안 먹은 걸로 적어 뒀어요.';
  if (has((e) => e.type === 'appointment')) return '일정 기억해 둘게요.';
  if (has((e) => e.type === 'note')) return '메모로 남겨 뒀어요.';
  return '알려 줘서 고마워요. 적어 뒀어요.';
}
