import { useEffect, useState } from 'preact/hooks';
import { dataUrl, pts } from '../lib';
import { Section } from '../components';
import type { GamePlay } from '../../../server/src/types';

const cache = new Map<string, Promise<Record<number, GamePlay[]>>>();
function loadPlays(sp: number, v: number) {
  const key = `${sp}:${v}`;
  if (!cache.has(key)) {
    for (const k of cache.keys()) if (k.startsWith(`${sp}:`)) cache.delete(k);
    cache.set(key, fetch(dataUrl(`plays-${sp}.json`, v)).then((r) => (r.ok ? r.json() : {})).catch(() => { cache.delete(key); return {}; }));
  }
  return cache.get(key)!;
}

/** The player's game so far: stat line, points over time, a field chart of his plays, and the play log. */
export function GameView({ id, sp, v, pos }: { id: number; sp: number; v: number; pos: string }) {
  const [plays, setPlays] = useState<GamePlay[] | null>(null);
  useEffect(() => {
    let alive = true;
    loadPlays(sp, v).then((all) => { if (alive) setPlays(all[id] ?? []); });
    return () => { alive = false; };
  }, [id, sp, v]);
  if (!plays || !plays.length) return null;
  return (
    <>
      <Section title="His game so far" sub="Rebuilt from ESPN's play-by-play, so totals can differ from the official score by a point here and there (stat corrections, unusual plays).">
        <div class="card"><StatLine plays={plays} pos={pos} /></div>
      </Section>
      <Section title="Fantasy points through the game">
        <div class="card"><PointsChart plays={plays} /></div>
      </Section>
      <Section title="Where he did it" sub="Each play drawn from the line of scrimmage to where it ended, with his offense moving right. ESPN gives direction (left, middle, right) and depth (short, deep), not exact spots, so lanes are approximate.">
        <div class="card"><Field plays={plays} /></div>
      </Section>
      <Section title="Play by play">
        <div class="card gv-log">
          {[...plays].reverse().map((p, k) => (
            <div class="gv-row" key={k}>
              <span class="muted small gv-when">Q{p.q} {p.clk}</span>
              <span class={`gv-dot k-${p.td ? 'td' : p.kind}`} />
              <span class="gv-text">{p.text}</span>
              <b class={p.pts > 0 ? 'up' : p.pts < 0 ? 'down' : 'muted'}>{p.pts > 0 ? '+' : p.pts < 0 ? '−' : ''}{Math.abs(p.pts) < 1 && p.pts !== 0 ? Math.abs(p.pts).toFixed(2) : pts(Math.abs(p.pts))}</b>
            </div>
          ))}
        </div>
      </Section>
    </>
  );
}

function StatLine({ plays, pos }: { plays: GamePlay[]; pos: string }) {
  const sum = (f: (p: GamePlay) => number) => plays.reduce((s, p) => s + f(p), 0);
  const pass = plays.filter((p) => p.role === 'passer' && ['catch', 'inc', 'int'].includes(p.kind));
  const rush = plays.filter((p) => p.role === 'rusher');
  const tgt = plays.filter((p) => p.role === 'target' && ['catch', 'inc', 'int'].includes(p.kind));
  const fumLost = plays.filter((p) => p.kind === 'fumble' && p.pts <= -2).length;
  const tiles: [string, string][] = [];
  if (pass.length) {
    tiles.push([`${pass.filter((p) => p.kind === 'catch').length}/${pass.length}`, 'completions'],
      [String(sum((p) => (p.role === 'passer' && p.kind === 'catch' ? p.yds : 0))), 'passing yards'],
      [String(pass.filter((p) => p.td).length), 'passing TD'], [String(pass.filter((p) => p.kind === 'int').length), 'INT']);
  }
  if (rush.length) tiles.push([String(rush.length), 'carries'], [String(sum((p) => (p.role === 'rusher' ? p.yds : 0))), 'rushing yards'], [String(rush.filter((p) => p.td).length), 'rushing TD']);
  if (tgt.length || pos === 'WR' || pos === 'TE') {
    tiles.push([`${tgt.filter((p) => p.kind === 'catch').length}/${tgt.length}`, 'catches / targets'],
      [String(sum((p) => (p.role === 'target' && p.kind === 'catch' ? p.yds : 0))), 'receiving yards'], [String(tgt.filter((p) => p.td).length), 'receiving TD']);
  }
  if (fumLost) tiles.push([String(fumLost), 'fumbles lost']);
  tiles.push([pts(sum((p) => p.pts)), 'fantasy points']);
  return <div class="pl-tiles">{tiles.map(([v, l]) => <div key={l}><span class="stat">{v}</span><span class="muted small">{l}</span></div>)}</div>;
}

function PointsChart({ plays }: { plays: GamePlay[] }) {
  const W = 640, H = 170, padL = 34, padR = 10, padT = 12, padB = 24;
  let c = 0;
  const pts0 = [{ el: 0, v: 0, td: false }, ...plays.map((p) => ({ el: p.el, v: (c += p.pts), td: p.td }))];
  const last = pts0.at(-1)!;
  const maxV = Math.max(5, ...pts0.map((p) => p.v)), minV = Math.min(0, ...pts0.map((p) => p.v));
  const X = (e: number) => padL + e * (W - padL - padR);
  const Y = (v: number) => padT + (H - padT - padB) * (1 - (v - minV) / (maxV - minV));
  let d = `M${X(0)},${Y(0)}`;
  for (const p of pts0.slice(1)) d += ` H${X(p.el)} V${Y(p.v)}`;
  d += ` H${X(Math.max(last.el, 0))}`;
  const step = maxV > 30 ? 10 : 5;
  const ticks: number[] = [];
  for (let t = Math.ceil(minV / step) * step; t <= maxV; t += step) ticks.push(t);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} class="gv-chart" role="img" aria-label="Fantasy points through the game">
      {[0.25, 0.5, 0.75].map((q) => <line key={q} x1={X(q)} x2={X(q)} y1={padT} y2={H - padB} stroke="var(--line)" />)}
      {ticks.map((t) => <g key={t}><line x1={padL} x2={W - padR} y1={Y(t)} y2={Y(t)} stroke="var(--line)" stroke-dasharray="2 4" /><text x={padL - 6} y={Y(t) + 4} text-anchor="end" class="pl-axis">{t}</text></g>)}
      {['Q1', 'Q2', 'Q3', 'Q4'].map((q, i) => <text key={q} x={X(i * 0.25 + 0.125)} y={H - 6} text-anchor="middle" class="pl-axis">{q}</text>)}
      <path d={d} fill="none" stroke="var(--accent)" stroke-width={2.5} stroke-linejoin="round" />
      {pts0.filter((p) => p.td).map((p, k) => <circle key={k} cx={X(p.el)} cy={Y(p.v)} r={5} fill="#f5b83d" stroke="var(--card)" stroke-width={2} />)}
    </svg>
  );
}

function Field({ plays }: { plays: GamePlay[] }) {
  const drawn = plays.filter((p) => ['run', 'catch', 'inc', 'int'].includes(p.kind) && p.role !== 'fumble');
  const [hover, setHover] = useState<number | null>(null);
  const W = 720, H = 340, ez = 60, yd = (W - 2 * ez) / 100;
  const X = (toGo: number) => ez + (100 - toGo) * yd;
  const lane = { L: H * 0.22, M: H * 0.5, R: H * 0.78 };
  const color = (p: GamePlay) => (p.td ? '#f5b83d' : p.kind === 'run' ? '#0aac23' : p.kind === 'catch' ? '#338ced' : p.kind === 'int' ? '#eb6263' : '#7d8899');
  return (
    <div class="gv-field-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} class="gv-field" role="img" aria-label="Field chart of his plays" onMouseLeave={() => setHover(null)}>
        <rect x={0} y={0} width={W} height={H} rx={10} fill="#123222" />
        <rect x={0} y={0} width={ez} height={H} fill="#0e281b" />
        <rect x={W - ez} y={0} width={ez} height={H} fill="#0e281b" />
        {Array.from({ length: 11 }, (_, k) => k * 10).map((y) => (
          <g key={y}>
            <line x1={X(100 - y)} x2={X(100 - y)} y1={0} y2={H} stroke="rgba(255,255,255,0.18)" />
            {y > 0 && y < 100 && <text x={X(100 - y)} y={16} text-anchor="middle" class="gv-yard">{y <= 50 ? y : 100 - y}</text>}
          </g>
        ))}
        <text x={W - ez / 2} y={H / 2} text-anchor="middle" class="gv-yard" transform={`rotate(90 ${W - ez / 2} ${H / 2})`}>END ZONE</text>
        {drawn.map((p, k) => {
          const jitter = ((k * 37) % 11 - 5) * 6;
          const y0 = lane[p.side] + jitter;
          const start = X(p.los);
          const reach = p.kind === 'inc' || p.kind === 'int' ? (p.deep ? 22 : 8) : p.yds;
          const end = X(Math.max(0, Math.min(100, p.los - reach)));
          const c = color(p);
          const dim = hover != null && hover !== k;
          return (
            <g key={k} opacity={dim ? 0.25 : 1} onMouseEnter={() => setHover(k)} onClick={() => setHover(k)}>
              <line x1={start} x2={end} y1={y0} y2={y0} stroke="transparent" stroke-width={12} />
              <line x1={start} x2={end} y1={y0} y2={y0} stroke={c} stroke-width={3} stroke-linecap="round" stroke-dasharray={p.kind === 'inc' ? '5 5' : undefined} />
              <circle cx={start} cy={y0} r={3} fill="#e8edf3" />
              {p.kind === 'int' ? <text x={end} y={y0 + 5} text-anchor="middle" fill={c} font-size={16} font-weight={700}>×</text>
                : <circle cx={end} cy={y0} r={p.td ? 6 : 4.5} fill={c} stroke="#123222" stroke-width={1.5} />}
            </g>
          );
        })}
      </svg>
      <div class="gv-legend small">
        <span><i style={{ background: '#0aac23' }} />run</span><span><i style={{ background: '#338ced' }} />catch</span>
        <span><i style={{ background: '#7d8899' }} />incomplete</span><span><i style={{ background: '#eb6263' }} />interception</span>
        <span><i style={{ background: '#f5b83d' }} />touchdown</span><span><i class="los" />line of scrimmage</span>
      </div>
      <div class="muted small pl-dist-note">{hover != null ? <><b>Q{drawn[hover].q} {drawn[hover].clk}</b> · {drawn[hover].text}</> : 'Tap or hover a play for its description.'}</div>
    </div>
  );
}
