import type { ShareScope, TrendsData } from '../shared/types';
import { Calendar, HBars, longDate, Stat, TableView, TimeChart, type CellState } from './charts';

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const r1 = (v: number) => Math.round(v * 10) / 10;
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(r1(v))}`;
const fracOf = (iso: string) => { const d = new Date(iso); return (d.getHours() * 60 + d.getMinutes()) / 1440; };

type Show = Partial<Record<ShareScope, boolean>>;

/** 변화 탭과 진료용 요약이 함께 쓰는 카드 묶음 */
export function TrendCards({ t, show }: { t: TrendsData; show?: Show }) {
  const on = (k: ShareScope) => show?.[k] !== false;
  const bands = t.periodEnabled ? t.periods.map((p) => ({ from: p.start, to: p.end })) : [];
  const w = t.weight;
  const gl = (g: string) => t.glucose.filter((x) => x.group === g);
  const gStat = (g: string) => { const v = gl(g).map((x) => x.value); return v.length ? `${Math.round(mean(v))}` : '–'; };
  const gRange = (g: string) => { const v = gl(g).map((x) => x.value); return v.length ? `${Math.min(...v)}~${Math.max(...v)} · ${v.length}회` : '기록 없음'; };
  const tracked = t.med.days.filter((d) => d.tracked);
  const slotTotal = t.med.bySlot.reduce((a, s) => a + s.days, 0), slotTaken = t.med.bySlot.reduce((a, s) => a + s.taken, 0);
  const cal = t.med.days.map((d) => {
    const state: CellState = !d.tracked ? 'off' : d.taken >= d.plan ? 'full' : d.taken > 0 ? 'partial' : d.skipped ? 'skipped' : 'none';
    const tip = !d.tracked ? '해당 없음' : `${d.taken}/${d.plan} 먹음${d.skipped ? ` · 안 먹음 ${d.skipped}번` : ''}`;
    return { date: d.date, state, tip };
  });
  const empty = <p className="muted small">이 기간에는 기록이 없어요.</p>;

  return (
    <>
      {on('weight') && (
        <section className="card">
          <h2>체중</h2>
          {w.length ? (
            <>
              <div className="stats">
                <Stat label="최근" value={<>{w[w.length - 1].value}<small>kg</small></>} sub={longDate(w[w.length - 1].date)} />
                {w.length > 1 && <Stat label="기간 중 변화" value={<>{signed(w[w.length - 1].value - w[0].value)}<small>kg</small></>} sub={`${longDate(w[0].date)}부터`} />}
              </div>
              <TimeChart from={t.from} to={t.to} unit="kg" bands={bands} bandLabel="생리 기간"
                endLabel={`${w[w.length - 1].avg7}`}
                series={[
                  { key: 'raw', label: '그날 체중', color: 'var(--muted)', type: 'dots', faint: true, points: w.map((x) => ({ date: x.date, y: x.value })) },
                  { key: 'avg', label: '7일 평균', color: 'var(--accent)', type: 'line', points: w.map((x) => ({ date: x.date, y: x.avg7 })) },
                ]} />
              <TableView head={['날짜', '체중(kg)', '7일 평균']} rows={w.map((x) => [longDate(x.date), x.value, x.avg7])} />
            </>
          ) : empty}
        </section>
      )}

      {on('glucose') && (
        <section className="card">
          <h2>혈당</h2>
          {t.glucose.length ? (
            <>
              <div className="stats">
                <Stat label="공복·식전 평균" value={<>{gStat('fasting')}<small>mg/dL</small></>} sub={gRange('fasting')} />
                <Stat label="식후 평균" value={<>{gStat('post')}<small>mg/dL</small></>} sub={gRange('post')} />
              </div>
              <TimeChart from={t.from} to={t.to} unit="mg/dL" showLegend
                refBand={{ lo: t.target.lo, hi: t.target.hi, label: `공복 목표 ${t.target.lo}~${t.target.hi}` }}
                series={([['fasting', '공복·식전', 'var(--series-1)'], ['post', '식후', 'var(--series-2)'], ['other', '그 외', 'var(--series-3)']] as const)
                  .map(([k, label, color]) => ({ key: k, label, color, type: 'dots' as const, points: gl(k).map((x) => ({ date: x.date, y: x.value, frac: fracOf(x.at), tip: `${x.value}mg/dL${x.context ? ` (${x.context})` : ''}` })) }))
                  .filter((s) => s.points.length)} />
              <TableView head={['날짜', '혈당(mg/dL)', '상황']} rows={t.glucose.map((x) => [longDate(x.date), x.value, x.context ?? ''])} />
            </>
          ) : empty}
        </section>
      )}

      {on('food') && (
        <section className="card">
          <h2>간식</h2>
          {t.food.total ? (
            <>
              <div className="stats">
                <Stat label="기간 중" value={<>{t.food.total}<small>번</small></>} sub={`${t.food.days.length}일에 걸쳐`} />
                <Stat label="단 것" value={<>{t.food.days.reduce((a, d) => a + d.sweets, 0)}<small>번</small></>} />
              </div>
              <TimeChart from={t.from} to={t.to} height={150} integer unit="번"
                series={[{ key: 'snack', label: '간식·음료·야식', color: 'var(--accent)', type: 'bars', points: t.food.days.map((d) => ({ date: d.date, y: d.snacks, tip: `${d.snacks}번${d.sweets ? ` (단 것 ${d.sweets})` : ''}` })) }]} />
              {t.food.top.length > 0 && <p className="muted small">자주 먹은 것: {t.food.top.map((x) => `${x.name} ${x.n}번`).join(' · ')}</p>}
              <TableView head={['날짜', '간식', '그중 단 것']} rows={t.food.days.map((d) => [longDate(d.date), d.snacks, d.sweets])} />
            </>
          ) : empty}
        </section>
      )}

      {on('med') && (
        <section className="card">
          <h2>약</h2>
          {tracked.length ? (
            <>
              <div className="stats">
                <Stat label="먹은 비율" value={<>{slotTotal ? Math.round((slotTaken / slotTotal) * 100) : 0}<small>%</small></>} sub={`${slotTotal}번 중 ${slotTaken}번`} />
                <Stat label="기록 없는 날" value={<>{tracked.filter((d) => d.taken === 0 && !d.skipped).length}<small>일</small></>} sub={`${tracked.length}일 중`} />
              </div>
              <Calendar days={cal} />
              {t.med.bySlot.length > 0 && (
                <HBars max={100} rows={t.med.bySlot.map((s) => ({ label: s.slot, value: (s.taken / s.days) * 100, text: `${Math.round((s.taken / s.days) * 100)}% (${s.taken}/${s.days})` }))} />
              )}
              <TableView head={['날짜', '먹은 양', '하루 기준', '안 먹음']} rows={tracked.map((d) => [longDate(d.date), d.taken, d.plan, d.skipped])} />
            </>
          ) : <p className="muted small">처방에 하루 기준을 넣고 약을 기록하면 달력이 채워져요.</p>}
        </section>
      )}

      {on('injection') && t.injections.length > 0 && (
        <section className="card">
          <h2>주사</h2>
          <ul className="plain-list">
            {[...t.injections].reverse().map((i, k, arr) => {
              const prev = arr[k + 1];
              const gap = prev ? Math.round((Date.parse(i.date) - Date.parse(prev.date)) / 86400000) : null;
              return (
                <li key={i.at}>
                  <span className="grow">{longDate(i.date)} · {i.name}{i.dose != null ? ` ${i.dose}mg` : ''}{i.site ? ` · ${i.site}` : ''}</span>
                  <span className="muted small">{gap != null ? `${gap}일 만에` : ''}{prev && prev.dose != null && i.dose != null && prev.dose !== i.dose ? ` · 용량 ${prev.dose}→${i.dose}` : ''}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {on('mood') && (
        <section className="card">
          <h2>기분</h2>
          {t.mood.length ? (
            <>
              <div className="stats">
                <Stat label="평균" value={signed(mean(t.mood.map((x) => x.value)))} sub="−5 아주 나쁨 ~ +5 아주 좋음" />
                <Stat label="기록한 날" value={<>{t.mood.length}<small>일</small></>} />
              </div>
              <TimeChart from={t.from} to={t.to} height={170} yDomain={[-5, 5]} yTicks={[-5, 0, 5]} zero bands={bands} bandLabel="생리 기간" fmt={signed}
                series={[{ key: 'mood', label: '기분', color: 'var(--accent)', type: 'line', points: t.mood.map((x) => ({ date: x.date, y: x.value })) }]} />
              <TableView head={['날짜', '기분', '기록 수']} rows={t.mood.map((x) => [longDate(x.date), signed(x.value), x.n])} />
            </>
          ) : empty}
        </section>
      )}

      {on('symptom') && (
        <section className="card">
          <h2>증상</h2>
          {t.symptoms.length ? (
            <>
              <HBars rows={t.symptoms.map((s) => ({ label: s.name, value: s.days, text: `${s.days}일 · 평균 ${s.avg}/5` }))} />
              <TableView head={['증상', '기록한 날', '평균 강도', '가장 셀 때']} rows={t.symptoms.map((s) => [s.name, s.days, s.avg, s.max])} />
            </>
          ) : empty}
        </section>
      )}

      {on('period') && t.periodEnabled && t.cycle.count > 0 && (
        <section className="card">
          <h2>생리주기</h2>
          <div className="stats">
            <Stat label="최근 시작" value={t.cycle.lastStart ? longDate(t.cycle.lastStart) : '–'} />
            <Stat label="평균 주기" value={t.cycle.avgCycle ? <>{t.cycle.avgCycle}<small>일</small></> : '–'} sub={t.cycle.avgLength ? `기간 평균 ${t.cycle.avgLength}일` : undefined} />
            <Stat label="다음 예상" value={t.cycle.nextExpected ? `${longDate(t.cycle.nextExpected)} 무렵` : '–'} sub={t.cycle.nextExpected ? '최근 주기 평균으로 어림' : '두 번 이상 기록되면 어림해요'} />
          </div>
          {t.cycle.recentGaps.length > 0 && <p className="muted small">최근 주기: {t.cycle.recentGaps.join('일 · ')}일</p>}
        </section>
      )}

      {on('injection') && on('symptom') && t.together && (
        <section className="card">
          <h2>함께 보기</h2>
          <div className="stats">
            <Stat label="주사 후 1~3일" value={<>{t.together.afterWith}<small>/{t.together.afterDays}일</small></>} sub={`메스꺼움 기록${t.together.afterAvg ? ` · 평균 ${t.together.afterAvg}/5` : ''}`} />
            <Stat label="그 외 날" value={<>{t.together.otherWith}<small>/{t.together.otherDays}일</small></>} sub={`메스꺼움 기록${t.together.otherAvg ? ` · 평균 ${t.together.otherAvg}/5` : ''}`} />
          </div>
          <p className="muted small">적어 둔 기록만 나란히 놓은 것이에요. 원인을 뜻하지는 않아요.</p>
        </section>
      )}
    </>
  );
}
