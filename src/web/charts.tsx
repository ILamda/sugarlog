import { useEffect, useRef, useState, type ReactNode } from 'react';

const DAY = 86400000;
const WD = '일월화수목금토';
const dayMs = (d: string) => Date.parse(d.slice(0, 10) + 'T00:00:00Z');
export const shortDate = (d: string) => { const [, m, dd] = d.slice(0, 10).split('-').map(Number); return `${m}/${dd}`; };
export const longDate = (d: string) => `${shortDate(d)}(${WD[new Date(dayMs(d)).getUTCDay()]})`;

function useWidth(): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function niceTicks(lo: number, hi: number, n = 4): number[] {
  if (hi <= lo) hi = lo + 1;
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const start = Math.floor(lo / step) * step;
  const out: number[] = [];
  for (let v = start; v <= hi + step * 0.999; v += step) out.push(+v.toFixed(6));
  return out;
}

export interface Point { date: string; y: number; frac?: number; tip?: string }
export interface Series {
  key: string; label: string; color: string;
  type: 'line' | 'dots' | 'bars';
  faint?: boolean;
  points: Point[];
}
interface Props {
  from: string; to: string; series: Series[];
  height?: number; unit?: string;
  yDomain?: [number, number]; yTicks?: number[];
  bands?: { from: string; to: string }[]; bandLabel?: string;
  refBand?: { lo: number; hi: number; label: string };
  zero?: boolean; integer?: boolean;
  fmt?: (v: number) => string;
  endLabel?: string;
  showLegend?: boolean;
}

/** 날짜 축 하나, 값 축 하나짜리 그래프 (선 · 점 · 막대). 가리키면 그 날의 값을 보여 준다. */
export function TimeChart(p: Props) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<string | null>(null);
  const H = p.height ?? 200;
  const fmt = p.fmt ?? ((v: number) => String(+v.toFixed(1)));
  const all = p.series.flatMap((s) => s.points);
  const ys = all.map((q) => q.y);
  if (p.refBand) ys.push(p.refBand.lo, p.refBand.hi);
  if (p.zero) ys.push(0);
  let [lo, hi] = p.yDomain ?? [Math.min(...ys), Math.max(...ys)];
  if (!p.yDomain) { const pad = Math.max((hi - lo) * 0.12, p.integer ? 0.5 : 0.4); lo = p.series.some((s) => s.type === 'bars') ? 0 : lo - pad; hi += pad; }
  const ticks = p.yTicks ?? niceTicks(lo, hi, 4).filter((t) => !p.integer || Number.isInteger(t));
  lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1]);

  const m = { l: 36, r: p.endLabel ? 46 : 12, t: 10, b: 24 };
  const W = Math.max(width, 200);
  const t0 = dayMs(p.from), t1 = dayMs(p.to) + DAY;
  const x = (d: string, frac = 0.5) => m.l + ((dayMs(d) + frac * DAY - t0) / (t1 - t0)) * (W - m.l - m.r);
  const y = (v: number) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b);
  const nDays = Math.round((t1 - t0) / DAY);
  const xStep = Math.max(1, Math.ceil(nDays / Math.max(2, Math.floor((W - m.l - m.r) / 64))));
  const xTicks: string[] = [];
  for (let i = nDays - 1; i >= 0; i -= xStep) xTicks.push(new Date(t0 + i * DAY).toISOString().slice(0, 10));
  const dayW = (W - m.l - m.r) / nDays;

  const dates = [...new Set(all.map((q) => q.date.slice(0, 10)))].sort();
  const onMove = (ev: React.PointerEvent) => {
    if (!dates.length) return;
    const px = ev.clientX - ev.currentTarget.getBoundingClientRect().left;
    let best = dates[0];
    for (const d of dates) if (Math.abs(x(d) - px) < Math.abs(x(best) - px)) best = d;
    setHover(best);
  };
  const hx = hover ? x(hover) : 0;
  const last = p.series.find((s) => s.type === 'line')?.points.slice(-1)[0];

  return (
    <div className="chart" ref={ref}>
      {(p.showLegend ?? p.series.length > 1) && (
        <div className="legend">
          {p.series.map((s) => (
            <span key={s.key}><i className={`key ${s.type}`} style={{ background: s.type === 'line' ? undefined : s.color, borderColor: s.color, opacity: s.faint ? 0.55 : 1 }} />{s.label}</span>
          ))}
          {p.bands?.length && p.bandLabel ? <span><i className="key band" />{p.bandLabel}</span> : null}
          {p.refBand && <span><i className="key band ref" />{p.refBand.label}</span>}
        </div>
      )}
      {width > 0 && (
        <svg width={W} height={H} role="img" aria-label={`${p.series.map((s) => s.label).join(', ')} 그래프`}
          onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} style={{ touchAction: 'pan-y' }}>
          {p.bands?.map((b) => {
            const a = Math.max(dayMs(b.from), t0), z = Math.min(dayMs(b.to) + DAY, t1);
            if (z <= a) return null;
            const xa = m.l + ((a - t0) / (t1 - t0)) * (W - m.l - m.r), xz = m.l + ((z - t0) / (t1 - t0)) * (W - m.l - m.r);
            return <rect key={b.from} x={xa} y={m.t} width={xz - xa} height={H - m.t - m.b} className="period-band" />;
          })}
          {p.refBand && (
            <>
              <rect x={m.l} y={y(p.refBand.hi)} width={W - m.l - m.r} height={y(p.refBand.lo) - y(p.refBand.hi)} className="ref-band" />
            </>
          )}
          {ticks.map((t) => (
            <g key={t}>
              <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} className={p.zero && t === 0 ? 'axis' : 'grid'} />
              <text x={m.l - 6} y={y(t) + 4} textAnchor="end" className="tick">{fmt(t)}</text>
            </g>
          ))}
          {xTicks.map((d) => <text key={d} x={x(d)} y={H - 6} textAnchor="middle" className="tick">{shortDate(d)}</text>)}
          {p.series.map((s) => {
            if (s.type === 'bars') {
              const bw = Math.max(2, Math.min(24, dayW - 2));
              return s.points.map((q) => {
                const top = y(q.y), h = y(0) - top;
                return <path key={s.key + q.date} fill={s.color} opacity={hover && hover !== q.date ? 0.55 : 1}
                  d={`M${x(q.date) - bw / 2},${y(0)} v${-Math.max(0, h - 4)} q0,-4 4,-4 h${bw - 8} q4,0 4,4 v${Math.max(0, h - 4)} z`} />;
              });
            }
            if (s.type === 'line') {
              const d = s.points.map((q, i) => `${i ? 'L' : 'M'}${x(q.date, q.frac).toFixed(1)},${y(q.y).toFixed(1)}`).join('');
              return (
                <g key={s.key}>
                  <path d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                  {s.points.length <= 45 && s.points.map((q) => <circle key={q.date} cx={x(q.date, q.frac)} cy={y(q.y)} r={s.points.length === 1 ? 4 : 2.5} fill={s.color} />)}
                </g>
              );
            }
            return s.points.map((q, i) => (
              <circle key={s.key + i} cx={x(q.date, q.frac)} cy={y(q.y)} r={s.faint ? 3 : 4} fill={s.color} opacity={s.faint ? 0.5 : 1} className="dot" />
            ));
          })}
          {last && p.endLabel && <text x={W - m.r + 6} y={y(last.y) + 4} className="end-label">{p.endLabel}</text>}
          {hover && <line x1={hx} x2={hx} y1={m.t} y2={H - m.b} className="cross" />}
        </svg>
      )}
      {hover && (
        <div className="tip" style={{ left: Math.min(Math.max(hx, 70), W - 70) }}>
          <b>{longDate(hover)}</b>
          {p.series.flatMap((s) => s.points.filter((q) => q.date.slice(0, 10) === hover).map((q, i) => (
            <span key={s.key + i}><i className="key line" style={{ borderColor: s.color }} /><b>{q.tip ?? `${fmt(q.y)}${p.unit ?? ''}`}</b> {s.label}</span>
          )))}
        </div>
      )}
    </div>
  );
}

/** 항목별 가로 막대 (빈도 등) */
export function HBars({ rows, max, color = 'var(--accent)' }: { rows: { label: string; value: number; text: string }[]; max?: number; color?: string }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="hbars">
      {rows.map((r) => (
        <div key={r.label} className="hbar" title={`${r.label}: ${r.text}`}>
          <span className="hbar-label">{r.label}</span>
          <span className="hbar-track"><i style={{ width: `${Math.max(2, (r.value / top) * 100)}%`, background: color }} /></span>
          <span className="hbar-text">{r.text}</span>
        </div>
      ))}
    </div>
  );
}

export type CellState = 'off' | 'none' | 'partial' | 'full' | 'skipped';
/** 달력 모양 복약 기록. 한 줄이 한 주(일~토). */
export function Calendar({ days }: { days: { date: string; state: CellState; tip: string }[] }) {
  const [sel, setSel] = useState<string | null>(null);
  if (!days.length) return null;
  const lead = new Date(dayMs(days[0].date)).getUTCDay();
  const cells: (typeof days[number] | null)[] = [...Array(lead).fill(null), ...days];
  const cur = days.find((d) => d.date === sel);
  return (
    <div className="cal-wrap">
      <div className="cal" role="grid" aria-label="날짜별 복약 기록">
        {[...WD].map((w) => <span key={w} className="cal-head">{w}</span>)}
        {cells.map((c, i) => c ? (
          <button key={c.date} type="button" className={`cal-cell ${c.state} ${sel === c.date ? 'sel' : ''}`} aria-label={`${longDate(c.date)} ${c.tip}`} title={`${longDate(c.date)} · ${c.tip}`}
            onPointerEnter={() => setSel(c.date)} onFocus={() => setSel(c.date)} onClick={() => setSel(c.date)}>
            {c.state === 'skipped' ? '×' : new Date(dayMs(c.date)).getUTCDate() === 1 ? <small>{shortDate(c.date).split('/')[0]}월</small> : null}
          </button>
        ) : <span key={`e${i}`} />)}
      </div>
      <p className="cal-tip muted small" aria-live="polite">{cur ? `${longDate(cur.date)} · ${cur.tip}` : '칸을 누르면 그날 기록이 보여요.'}</p>
      <div className="legend">
        <span><i className="cal-key full" />다 먹음</span>
        <span><i className="cal-key partial" />일부</span>
        <span><i className="cal-key skipped">×</i>안 먹음</span>
        <span><i className="cal-key none" />기록 없음</span>
      </div>
    </div>
  );
}

export function TableView({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  if (!rows.length) return null;
  return (
    <details className="table-view">
      <summary>표로 보기</summary>
      <div className="table-scroll">
        <table>
          <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, k) => <td key={k}>{c}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return <div className="stat"><span className="stat-label">{label}</span><span className="stat-value">{value}</span>{sub && <span className="stat-sub">{sub}</span>}</div>;
}
