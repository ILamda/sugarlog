import { describe, expect, it } from 'vitest';
import { parseInput, type ParseCtx } from '../src/parser';
import { localDateStr, toLocal } from '../src/parser/time';

const tz = 'Asia/Seoul';
// 2026-12-24 (목) 09:14 KST
const mk = (hhmm = '09:14'): ParseCtx => ({
  now: new Date(`2026-12-24T${hhmm}:00+09:00`),
  tz,
  slots: { 아침: '08:00', 점심: '12:30', 저녁: '19:00', '자기 전': '23:00' },
  prescriptions: [
    { id: 'rx1', name: '당뇨약', aliases: ['약'], kind: 'pill' },
    { id: 'rx2', name: '마운자로', aliases: [], kind: 'injection', doseMg: 5 },
  ],
});
const hm = (d: Date) => toLocal(d, tz).toISOString().slice(11, 16);
const day = (d: Date) => localDateStr(d, tz);
const p = (t: string, hhmm?: string) => parseInput(t, mk(hhmm));

describe('체중', () => {
  it('몸무게 88kg', () => {
    const [a] = p('몸무게 88kg');
    expect(a).toMatchObject({ type: 'weight', value: 88, precision: 'now' });
  });
  it('단어 없이 단위만', () => expect(p('88.4키로')[0]).toMatchObject({ type: 'weight', value: 88.4 }));
  it('변화량은 체중으로 치지 않음', () => expect(p('체중 2kg 빠짐')[0].type).toBe('note'));
  it('어제 몸무게', () => {
    const [a] = p('어제 몸무게 87');
    expect(day(a.occurredAt)).toBe('2026-12-23');
    expect(a.precision).toBe('day');
  });
});

describe('혈당/혈압', () => {
  it('공복혈당', () => expect(p('공복혈당 112')[0]).toMatchObject({ type: 'glucose', value: 112, context: '공복' }));
  it('식후 2시간', () => {
    const [a, ...r] = p('점심 먹고 2시간 혈당 178', '15:00');
    expect(r).toHaveLength(0);
    expect(a).toMatchObject({ type: 'glucose', value: 178, context: '식후 2시간' });
  });
  it('시각과 값을 헷갈리지 않음', () => {
    const [a] = p('3시에 혈당 120', '16:00');
    expect(a).toMatchObject({ type: 'glucose', value: 120, precision: 'exact' });
    expect(hm(a.occurredAt)).toBe('15:00');
  });
  it('mmol 변환', () => expect(p('혈당 6.2')[0].value).toBe(112));
  it('혈압', () => expect(p('혈압 130/85')[0]).toMatchObject({ type: 'blood_pressure', value: 130, value2: 85 }));
});

describe('약', () => {
  it('아침약 먹음', () => {
    const [a] = p('아침 당뇨약 먹음');
    expect(a).toMatchObject({ type: 'med', slot: '아침', status: 'taken', rxId: 'rx1', precision: 'now' });
  });
  it('늦은 기록: 먹었는데 안 썼어', () => {
    const [a, ...r] = p('맞다 어제 아침에 약 먹었는데 안 썼어');
    expect(r).toHaveLength(0);
    expect(a).toMatchObject({ type: 'med', slot: '아침', status: 'taken', precision: 'approx' });
    expect(day(a.occurredAt)).toBe('2026-12-23');
    expect(hm(a.occurredAt)).toBe('08:00');
  });
  it('깜빡함 = 건너뜀', () => expect(p('저녁약 깜빡함')[0]).toMatchObject({ type: 'med', slot: '저녁', status: 'skipped' }));
  it('안 먹음', () => expect(p('점심약 안 먹었어')[0]).toMatchObject({ slot: '점심', status: 'skipped' }));
  it('두 봉지', () => expect(p('아침에 두 봉지 먹음')[0]).toMatchObject({ type: 'med', slot: '아침', value: 2 }));
  it('시간대 없음', () => expect(p('약 먹음')[0]).toMatchObject({ type: 'med', slot: undefined, status: 'taken' }));
  it('거르고 몰아 먹기', () => {
    const r = p('점심약 거르고 저녁에 두 봉지 먹음', '20:00');
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ slot: '점심', status: 'skipped' });
    expect(r[1]).toMatchObject({ slot: '저녁', status: 'taken', value: 2 });
  });
  it('여러 시간대', () => {
    const r = p('어제 아침 점심 저녁 약 다 먹음');
    expect(r.map((x) => x.slot)).toEqual(['아침', '점심', '저녁']);
    expect(r.map((x) => hm(x.occurredAt))).toEqual(['08:00', '12:30', '19:00']);
  });
  it('오후에 "아침에 약 먹었어"는 아침 시각으로', () => {
    const [a] = p('아침에 약 먹었어', '21:00');
    expect(hm(a.occurredAt)).toBe('08:00');
  });
  it('오후에 "아침약 먹음"은 지금으로', () => {
    const [a] = p('아침약 먹음', '14:00');
    expect(a.precision).toBe('now');
    expect(a.slot).toBe('아침');
  });
  it('약간/예약은 약이 아님', () => {
    expect(p('약간 울렁')[0].type).toBe('symptom');
    expect(p('저녁에 병원 예약')[0].type).toBe('appointment');
  });
  it('해야 할 일은 기록 아님', () => {
    expect(p('저녁약 먹어야 하는데')[0].type).toBe('note');
    expect(p('주사 맞아야 함')[0].type).toBe('note');
  });
  it('질문은 기록 아님', () => {
    expect(p('아침약 먹었나?')[0]).toMatchObject({ type: 'query', queryOf: 'med', slot: '아침' });
    expect(p('아침약 먹었나')[0].type).toBe('query');
  });
});

describe('주사', () => {
  it('마운자로 맞음 5mg 왼쪽 배', () => {
    expect(p('마운자로 맞음 5mg 왼쪽 배')[0]).toMatchObject({
      type: 'injection', name: '마운자로', value: 5, context: '왼쪽 복부', status: 'taken', rxId: 'rx2',
    });
  });
  it('용량 생략 시 처방 용량', () => expect(p('주사 맞았어')[0]).toMatchObject({ type: 'injection', value: 5 }));
  it('비표준 용량 경고', () => expect(p('마운자로 6mg 맞음')[0].warnings).toHaveLength(1));
});

describe('여러 건', () => {
  it('세 건으로 쪼개기', () => {
    const r = p('아침약 먹고 몸무게 87.9, 약간 울렁');
    expect(r.map((x) => x.type)).toEqual(['med', 'weight', 'symptom']);
    expect(r[1].value).toBe(87.9);
  });
  it('연결어 없이', () => {
    const r = p('몸무게 88 혈당 120');
    expect(r.map((x) => [x.type, x.value])).toEqual([['weight', 88], ['glucose', 120]]);
  });
  it('약 + 체중', () => {
    const r = p('아침약 먹음 몸무게 88');
    expect(r.map((x) => x.type)).toEqual(['med', 'weight']);
    expect(r[0].slot).toBe('아침');
  });
});

describe('시간', () => {
  it('2시간 전', () => {
    const [a] = p('2시간 전에 약 먹음');
    expect(hm(a.occurredAt)).toBe('07:14');
    expect(a.value).toBeUndefined();
  });
  it('그저께 저녁', () => {
    const [a] = p('그저께 저녁약 먹었어');
    expect(day(a.occurredAt)).toBe('2026-12-22');
    expect(hm(a.occurredAt)).toBe('19:00');
  });
  it('요일', () => expect(day(p('월요일 몸무게 89')[0].occurredAt)).toBe('2026-12-21'));
  it('오후 3시 반', () => expect(hm(p('어제 오후 3시 반 혈당 140')[0].occurredAt)).toBe('15:30'));
});

describe('기분·증상', () => {
  it('좀 울렁거림', () => expect(p('좀 울렁거림')[0]).toMatchObject({ type: 'symptom', name: '메스꺼움', value: 2 }));
  it('두 개로 분리', () => {
    const r = p('기분 너무 안좋고 짜증남');
    expect(r.map((x) => [x.type, x.name, x.value])).toEqual([['mood', '기분', -3], ['symptom', '짜증', 3]]);
  });
  it('한 절에 여러 증상', () => expect(p('두통 울렁').map((x) => x.name).sort()).toEqual(['두통', '메스꺼움']));
  it('강도 수식어', () => {
    expect(p('울렁거려 죽겠다')[0].value).toBe(5);
    expect(p('엄청 피곤')[0]).toMatchObject({ name: '피로', value: 4 });
    expect(p('기분 좋음')[0]).toMatchObject({ type: 'mood', value: 2 });
    expect(p('약간 우울')[0].value).toBe(-2);
  });
  it('없어짐은 0', () => expect(p('두통 없어짐')[0]).toMatchObject({ name: '두통', value: 0 }));
  it('약 + 증상', () => expect(p('아침약 먹고 울렁거림').map((x) => x.type)).toEqual(['med', 'symptom']));
  it('세 건', () => expect(p('아침약 먹고 몸무게 87.9, 약간 울렁').map((x) => x.type)).toEqual(['med', 'weight', 'symptom']));
  it('위기 표현', () => expect(p('죽고 싶다')[0]).toMatchObject({ crisis: true }));
  it('관용구는 위기 아님', () => expect(p('짜증나 죽겠다')[0].crisis).toBe(false));
  it('개인 사전', () => {
    const ctx = { ...mk(), lexicon: [{ phrase: '속이 꿀렁', kind: 'symptom' as const, item: '메스꺼움', base: 3 }, { phrase: '오늘 아침 #', kind: 'pattern' as const, item: 'glucose' }] };
    expect(parseInput('속이 꿀렁꿀렁', ctx)[0]).toMatchObject({ type: 'symptom', name: '메스꺼움' });
    expect(parseInput('오늘 아침 110', ctx)[0]).toMatchObject({ type: 'glucose', value: 110, by: 'learned' });
  });
});

describe('못 알아들은 뒷부분 보존', () => {
  it('약 + 모르는 표현', () => {
    const r = p('아침약 먹고 속이 꿀렁꿀렁함');
    expect(r.map((x) => x.type)).toEqual(['med', 'note']);
    expect(r[1].clause).toBe('속이 꿀렁꿀렁함');
  });
  it('짧은 꼬리는 안 자름', () => expect(p('마운자로 맞고 왔음')).toHaveLength(1));
  it('식후 혈당은 그대로', () => expect(p('점심 먹고 2시간 혈당 178', '15:00')).toHaveLength(1));
});

describe('병원 예약', () => {
  it('다음주 화요일 오후 2시 내분비내과', () => {
    const [a] = p('다음주 화요일 오후 2시 내분비내과');
    expect(a).toMatchObject({ type: 'appointment', name: '내분비내과', precision: 'exact' });
    expect(day(a.occurredAt)).toBe('2026-12-29');
    expect(hm(a.occurredAt)).toBe('14:00');
  });
  it('내일 2시 병원 예약 → 오후', () => {
    const [a] = p('내일 2시 병원 예약');
    expect(day(a.occurredAt)).toBe('2026-12-25');
    expect(hm(a.occurredAt)).toBe('14:00');
  });
  it('날짜만', () => {
    const [a] = p('1월 5일 안과 예약');
    expect(a).toMatchObject({ type: 'appointment', name: '안과', precision: 'day' });
    expect(day(a.occurredAt)).toBe('2027-01-05');
  });
  it('30일 내과 예약', () => expect(day(p('30일 내과 예약')[0].occurredAt)).toBe('2026-12-30'));
  it('금요일 10시 반 치과', () => {
    const [a] = p('금요일 10시 반 치과 예약');
    expect(day(a.occurredAt)).toBe('2026-12-25');
    expect(hm(a.occurredAt)).toBe('10:30');
  });
  it('다녀온 건 예약 아님', () => expect(p('어제 병원 다녀옴')[0].type).toBe('note'));
  it('예약 + 메모', () => expect(p('다음주 월요일 3시 내분비내과 예약 피검사')[0]).toMatchObject({ type: 'appointment', context: '피검사' }));
});

describe('생리', () => {
  it('시작', () => expect(p('생리 시작')[0]).toMatchObject({ type: 'period', status: 'start', precision: 'day' }));
  it('어제 시작', () => expect(day(p('어제 생리 시작했어')[0].occurredAt)).toBe('2026-12-23'));
  it('끝', () => expect(p('생리 끝남')[0]).toMatchObject({ type: 'period', status: 'end' }));
  it('3일차', () => {
    const [a] = p('생리 3일차');
    expect(a.status).toBe('start');
    expect(day(a.occurredAt)).toBe('2026-12-22');
  });
  it('양', () => expect(p('생리 양 많음')[0]).toMatchObject({ type: 'period', status: 'flow', context: '많음' }));
  it('생리통은 증상', () => expect(p('생리통 심함')[0]).toMatchObject({ type: 'symptom', name: '생리통', value: 4 }));
  it('예정은 기록 아님', () => expect(p('생리 곧 할 것 같음')[0].type).toBe('note'));
});

describe('먹은 것', () => {
  it('간식 쿠키 2개', () => expect(p('간식 쿠키 2개')[0]).toMatchObject({ type: 'food', name: '쿠키', value: 2, unit: '개', context: '간식', status: 'sweet' }));
  it('아이스크림 먹음', () => expect(p('아이스크림 먹음')[0]).toMatchObject({ type: 'food', name: '아이스크림', context: '간식', status: 'sweet' }));
  it('콜라 마심', () => expect(p('콜라 한 캔 마셨어')[0]).toMatchObject({ type: 'food', name: '콜라', value: 1, unit: '캔', context: '음료', status: 'sweet' }));
  it('야식', () => expect(p('야식으로 라면 먹음')[0]).toMatchObject({ type: 'food', name: '라면', context: '야식' }));
  it('끼니', () => expect(p('점심 먹음')[0]).toMatchObject({ type: 'food', context: '식사', name: '점심' }));
  it('끼니 메뉴', () => expect(p('점심에 김치찌개 먹었어')[0]).toMatchObject({ type: 'food', name: '김치찌개', context: '식사' }));
  it('약과는 약이 아님', () => expect(p('약과 먹음')[0]).toMatchObject({ type: 'food', name: '약과', status: 'sweet' }));
  it('약 먹음은 여전히 약', () => expect(p('약 먹음')[0].type).toBe('med'));
  it('약 + 간식', () => expect(p('아침약 먹고 초코파이 먹음').map((x) => x.type)).toEqual(['med', 'food']));
  it('간식 + 기분', () => expect(p('케이크 먹고 기분 좋음').map((x) => x.type)).toEqual(['food', 'mood']));
  it('식후 혈당은 한 건', () => expect(p('점심 먹고 2시간 혈당 178', '15:00').map((x) => x.type)).toEqual(['glucose']));
  it('간식 + 혈당', () => {
    const r = p('쿠키 먹고 혈당 180');
    expect(r.map((x) => x.type)).toEqual(['food', 'glucose']);
    expect(r[0].name).toBe('쿠키');
    expect(r[1]).toMatchObject({ value: 180, context: '식후' });
  });
  it('먹어야지는 기록 아님', () => expect(p('간식 먹어야지')[0].type).toBe('note'));
  it('안 먹음은 기록 아님', () => expect(p('오늘 간식 안 먹음')[0].type).toBe('note'));
  it('어제 저녁에 떡볶이', () => {
    const [a] = p('어제 저녁에 떡볶이 먹었어');
    expect(a).toMatchObject({ type: 'food', name: '떡볶이' });
    expect(day(a.occurredAt)).toBe('2026-12-23');
  });
});

import { greeting, reply } from '../src/web/voice';
describe('말 건네기', () => {
  const slots = { 아침: '08:00', 점심: '12:30', 저녁: '19:00', 자기전: '22:30' };
  const med = (slot: string, state: string) => ({ rxId: 'r', rxName: '약', unit: '봉지', slot, plan: 1, state, bags: null, at: null, eventId: null });
  const t = (meds: any[]): any => ({ date: '2026-12-24', meds, injections: [], extras: [], upcoming: [], yesterdayMissing: 0, hasRx: true });
  const at = (h: number) => new Date(2026, 11, 24, h, 0);
  it('시간대 인사', () => expect(greeting(null, slots, at(7))).toBe('좋은 아침이에요. 잘 잤어요?'));
  it('지난 약을 먼저 묻는다', () => expect(greeting(t([med('아침', 'none'), med('저녁', 'none')]), slots, at(10))).toBe('아침 약은 챙겼어요?'));
  it('다 챙긴 저녁', () => expect(greeting(t([med('아침', 'taken'), med('저녁', 'taken')]), slots, at(20))).toBe('오늘 챙길 건 다 했어요. 하루 어땠어요?'));
  it('기분이 나쁠 때의 대답', () => {
    const r: any = { entryId: 'e', items: [{ kind: 'saved', warnings: [], event: { type: 'mood', value_num: -3, is_late: 0 } }] };
    expect(reply(r)).toContain('힘들었겠어요');
  });
  it('질문에 답한 경우는 덧붙이지 않는다', () => expect(reply({ entryId: 'e', items: [{ kind: 'answer', message: 'x' }] } as any)).toBeNull());
});
