import { describe, expect, it } from 'vitest';
import { parseAiResponse } from '../src/server/ai';
import { computeDue } from '../src/server/notify';
import { vapidJwt } from '../src/server/push';
import { DEFAULT_SETTINGS, type Rx } from '../src/shared/types';

describe('AI 응답 검증', () => {
  it('정상 응답', () => {
    expect(parseAiResponse('{"labels":[{"i":0,"type":"symptom","conf":0.9},{"i":1,"type":"weight","conf":0.8}]}', 2))
      .toEqual([{ type: 'symptom', conf: 0.9 }, { type: 'weight', conf: 0.8 }]);
  });
  it('앞뒤에 다른 글이 붙어도', () => expect(parseAiResponse('답: {"labels":[{"i":0,"type":"note","conf":1}]} 끝', 1)[0]?.type).toBe('note'));
  it('목록 밖 종류·범위 밖 번호는 버림', () => {
    expect(parseAiResponse('{"labels":[{"i":0,"type":"diagnosis","conf":1},{"i":5,"type":"weight","conf":1}]}', 1)).toEqual([null]);
  });
  it('형식이 깨지면 전부 null', () => expect(parseAiResponse('모르겠어요', 2)).toEqual([null, null]));
});

const user = { id: 'u', email: 'a@b.c', timezone: 'Asia/Seoul', settings: structuredClone(DEFAULT_SETTINGS) };
const pill: Rx = { id: 'rx1', name: '당뇨약', aliases: [], kind: 'pill', start_date: '2026-12-01', total_units: null, unit_name: '봉지', daily_plan: { 아침: 1, 저녁: 1 }, weekly_day: null, dose_mg: null, active: true };
const inj: Rx = { ...pill, id: 'rx2', name: '마운자로', kind: 'injection', daily_plan: {}, weekly_day: 6, dose_mg: 5 };
const at = (s: string) => new Date(`${s}:00+09:00`);
const noInj = () => false;

describe('놓쳤을 때만 알림', () => {
  it('기준 시각 + 2시간 전에는 안 보냄', () => expect(computeDue(user, [pill], [], noInj, at('2026-12-24T09:30'))).toEqual([]));
  it('지나면 보냄', () => {
    const d = computeDue(user, [pill], [], noInj, at('2026-12-24T10:05'));
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ key: 'med:rx1:2026-12-24:아침', body: '아침 약 기록이 아직 없어요.' });
  });
  it('기록이 있으면 안 보냄', () => {
    const ev = [{ id: 'e', ref_id: 'rx1', slot: '아침', status: 'taken', value_num: 1, occurred_at: '' }];
    expect(computeDue(user, [pill], ev, noInj, at('2026-12-24T10:05'))).toEqual([]);
  });
  it('건너뜀으로 적었어도 안 보냄', () => {
    const ev = [{ id: 'e', ref_id: 'rx1', slot: '아침', status: 'skipped', value_num: null, occurred_at: '' }];
    expect(computeDue(user, [pill], ev, noInj, at('2026-12-24T10:05'))).toEqual([]);
  });
  it('아침에 두 봉지 먹었으면 저녁 알림 없음', () => {
    const ev = [{ id: 'e', ref_id: 'rx1', slot: '아침', status: 'taken', value_num: 2, occurred_at: '' }];
    expect(computeDue(user, [pill], ev, noInj, at('2026-12-24T21:10'))).toEqual([]);
  });
  it('너무 늦으면 안 보냄', () => expect(computeDue(user, [pill], [], noInj, at('2026-12-24T14:00'))).toEqual([]));
  it('조용한 시간에는 안 보냄', () => {
    const u = { ...user, settings: { ...user.settings, slots: { ...user.settings.slots, 저녁: '21:30' } } };
    expect(computeDue(u, [pill], [{ id: 'e', ref_id: 'rx1', slot: '아침', status: 'taken', value_num: 1, occurred_at: '' }], noInj, at('2026-12-24T23:40'))).toEqual([]);
  });
  it('주사: 당일 저녁과 다음 날 아침', () => {
    expect(computeDue(user, [inj], [], noInj, at('2026-12-26T19:00'))).toEqual([]);
    expect(computeDue(user, [inj], [], noInj, at('2026-12-26T20:05'))[0].key).toBe('inj:rx2:2026-12-26:0');
    expect(computeDue(user, [inj], [], noInj, at('2026-12-27T09:10'))[0].key).toBe('inj:rx2:2026-12-26:1');
    expect(computeDue(user, [inj], [], () => true, at('2026-12-26T20:05'))).toEqual([]);
    expect(computeDue(user, [inj], [], noInj, at('2026-12-28T09:10'))).toEqual([]);
  });
});

describe('푸시 서명', () => {
  it('만든 토큰이 공개키로 검증됨', async () => {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const env = { privateJwk: JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)), subject: 'mailto:a@b.c' };
    const jwt = await vapidJwt(env, 'https://fcm.googleapis.com');
    const [h, b, s] = jwt.split('.');
    const dec = (x: string) => Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, dec(s), new TextEncoder().encode(`${h}.${b}`))).toBe(true);
    expect(JSON.parse(new TextDecoder().decode(dec(b)))).toMatchObject({ aud: 'https://fcm.googleapis.com', sub: 'mailto:a@b.c' });
  });
});

import { buildAdherence, buildPeriods, summarize } from '../src/server/trends';

describe('변화 집계', () => {
  const ev = (o: any) => ({ type: 'note', occurred_at: `${o.local_date}T03:00:00.000Z`, value_num: null, value_num2: null, context: null, name: null, ref_id: null, slot: null, status: null, ...o });
  it('생리주기: 평균과 다음 예상', () => {
    const evs = [
      ev({ type: 'period', status: 'start', local_date: '2026-10-01' }), ev({ type: 'period', status: 'end', local_date: '2026-10-05' }),
      ev({ type: 'period', status: 'start', local_date: '2026-10-29' }), ev({ type: 'period', status: 'start', local_date: '2026-10-31' }),
      ev({ type: 'period', status: 'start', local_date: '2026-11-28' }),
    ];
    const { periods, cycle } = buildPeriods(evs, '2026-12-10');
    expect(cycle).toMatchObject({ count: 3, avgCycle: 29, avgLength: 5, nextExpected: '2026-12-27' });
    expect(periods[0]).toEqual({ start: '2026-10-01', end: '2026-10-05', estimated: false });
    expect(periods[2]).toEqual({ start: '2026-11-28', end: '2026-12-02', estimated: true });
  });
  it('복약: 다 먹음 / 일부 / 기록 없음', () => {
    const rx: any = { id: 'r', kind: 'pill', daily_plan: { 아침: 1, 저녁: 1 }, start_date: null };
    const evs = [
      ev({ type: 'med', status: 'taken', value_num: 1, slot: '아침', ref_id: 'r', local_date: '2026-12-01' }),
      ev({ type: 'med', status: 'taken', value_num: 1, slot: '저녁', ref_id: 'r', local_date: '2026-12-01' }),
      ev({ type: 'med', status: 'taken', value_num: 1, slot: '아침', ref_id: 'r', local_date: '2026-12-02' }),
    ];
    const { days, bySlot } = buildAdherence(evs, [rx], '2026-11-30', '2026-12-03');
    expect(days.map((d) => [d.tracked, d.taken])).toEqual([[false, 0], [true, 2], [true, 1], [true, 0]]);
    expect(bySlot.find((s) => s.slot === '아침')).toMatchObject({ taken: 2, days: 3 });
  });
  it('간식은 끼니를 빼고 센다', () => {
    const evs = [
      ev({ type: 'food', context: '간식', name: '쿠키', status: 'sweet', local_date: '2026-12-01' }),
      ev({ type: 'food', context: '식사', name: '점심', local_date: '2026-12-01' }),
      ev({ type: 'weight', value_num: 88, local_date: '2026-12-01' }), ev({ type: 'weight', value_num: 87, local_date: '2026-12-03' }),
    ];
    const t = summarize(evs, [], '2026-12-01', '2026-12-03', '2026-12-03');
    expect(t.food).toMatchObject({ total: 1, days: [{ date: '2026-12-01', snacks: 1, sweets: 1 }] });
    expect(t.weight[1]).toMatchObject({ value: 87, avg7: 87.5 });
  });
});
