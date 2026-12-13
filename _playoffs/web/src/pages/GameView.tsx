import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { dataUrl, pts } from '../lib';
import { Section } from '../components';
import type { DefenseGame, GamePlay } from '../../../server/src/types';

const cache = new Map<string, Promise<Record<number, GamePlay[]>>>();
export function loadPlays(sp: number, v: number) {
  const key = `${sp}:${v}`;
  if (!cache.has(key)) {
    for (const k of cache.keys()) if (k.startsWith(`${sp}:`)) cache.delete(k);
    cache.set(key, fetch(dataUrl(`plays-${sp}.json`, v)).then((r) => (r.ok ? r.json() : {})).catch(() => { cache.delete(key); return {}; }));
  }
  return cache.get(key)!;
}

/** The element's width, kept current, so charts draw at their real size (readable text on phones). */
function useWidth(init: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(init);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setW(Math.max(300, Math.round(el.clientWidth)));
    measure(); // before the first paint, so charts don't draw at the default width and then jump
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const dcache = new Map<string, Promise<Record<number, DefenseGame>>>();
function loadDefense(sp: number, v: number) {
  const key = `${sp}:${v}`;
  if (!dcache.has(key)) {
    for (const k of dcache.keys()) if (k.startsWith(`${sp}:`)) dcache.delete(k);
    dcache.set(key, fetch(dataUrl(`defense-${sp}.json`, v)).then((r) => (r.ok ? r.json() : {})).catch(() => { dcache.delete(key); return {}; }));
  }
  return dcache.get(key)!;
}

const LOG_DOT: Record<string, string> = { fg: 'catch', xp: 'catch', fr: 'run', ff: 'run', block: 'run', safety: 'run', sack: 'sack' };

function PlayLog({ plays }: { plays: GamePlay[] }) {
  return (
    <Section title="Play by play">
      <div class="card gv-log">
        {[...plays].reverse().map((p, k) => (
          <div class="gv-row" key={k}>
            <span class="muted small gv-when">Q{p.q} {p.clk}</span>
            <span class={`gv-dot k-${p.td && p.kind !== 'int' ? 'td' : p.good === false ? 'int' : p.role === 'defense' || p.role === 'kicker' ? LOG_DOT[p.kind] ?? 'run' : p.kind}`} />
            <span class="gv-text">{p.text}</span>
            <b class={p.pts > 0 ? 'up' : p.pts < 0 ? 'down' : 'muted'}>{p.pts > 0 ? '+' : p.pts < 0 ? '−' : ''}{Math.abs(p.pts) < 1 && p.pts !== 0 ? Math.abs(p.pts).toFixed(2) : pts(Math.abs(p.pts))}</b>
          </div>
        ))}
      </div>
    </Section>
  );
}

/** The player's game so far: stat line, points over time, a chart of what he did, and the play log. A kicker gets a
 *  kick chart; a team defense gets points allowed through the game and the opponent's drives. */
export function GameView({ id, sp, v, pos, done }: { id: number; sp: number; v: number; pos: string; done?: boolean }) {
  const [plays, setPlays] = useState<GamePlay[] | null>(null);
  const [def, setDef] = useState<DefenseGame | null>(null);
  useEffect(() => {
    let alive = true;
    loadPlays(sp, v).then((all) => { if (alive) setPlays(all[id] ?? []); });
    if (pos === 'D/ST') loadDefense(sp, v).then((all) => { if (alive) setDef(all[id] ?? null); });
    return () => { alive = false; };
  }, [id, sp, v, pos]);
  if (pos === 'D/ST') {
    if (!def) return null;
    const list = plays ?? [];
    return (
      <>
        <Section title={done ? "Their game" : "Their game so far"} sub="Rebuilt from ESPN's play-by-play. Tackles for loss and a few other small bonuses aren't in the play text, so the total can be off by about a point.">
          <div class="card"><DefenseStats plays={list} d={def} /></div>
        </Section>
        <Section title="Points allowed" sub={`Every score ${def.opp} put up, against the league's points-allowed tiers. ${done ? 'The shaded band is where they finished.' : 'The shaded band is where they stand now.'}`}>
          <div class="card"><PointsAllowed d={def} /></div>
        </Section>
        <Section title={`${def.opp}'s drives`} sub={`Each ${def.opp} possession, from where it started to where it ended, attacking the end zone on the right. Ticks mark sacks (a faint line shows ground lost after one); × marks takeaways.`}>
          <div class="card"><Drives d={def} plays={list} /></div>
        </Section>
        {list.length > 0 && <PlayLog plays={list} />}
      </>
    );
  }
  if (!plays || !plays.length) return null;
  if (pos === 'K') {
    return (
      <>
        <Section title={done ? "His game" : "His game so far"} sub="Rebuilt from ESPN's play-by-play.">
          <div class="card"><KickerStats plays={plays} /></div>
        </Section>
        <Section title="Fantasy points through the game">
          <div class="card"><PointsChart plays={plays} /></div>
        </Section>
        <Section title="Every kick" sub="Field goals by distance, kicked toward the goal posts on the right. Numbers are yards to the posts; misses show which way they went.">
          <div class="card"><Kicks plays={plays} /></div>
        </Section>
        <PlayLog plays={plays} />
      </>
    );
  }
  return (
    <>
      <Section title={done ? "His game" : "His game so far"} sub="Rebuilt from ESPN's play-by-play, so totals can differ from the official score by a point here and there (stat corrections, unusual plays).">
        <div class="card"><StatLine plays={plays} pos={pos} /></div>
      </Section>
      <Section title="Fantasy points through the game">
        <div class="card"><PointsChart plays={plays} /></div>
      </Section>
      <Section title="Where he did it" sub="Each play drawn from the line of scrimmage to where it ended, with his offense moving right. ESPN gives direction (left, middle, right) and depth (short, deep), not exact spots, so lanes are approximate.">
        <div class="card"><Field plays={plays} /></div>
      </Section>
<PlayLog plays={plays} />
    </>
  );
}

function StatLine({ plays, pos }: { plays: GamePlay[]; pos: string }) {
  const sum = (f: (p: GamePlay) => number) => plays.reduce((s, p) => s + f(p), 0);
  const pass = plays.filter((p) => p.role === 'passer' && ['catch', 'inc', 'int'].includes(p.kind));
  const rush = plays.filter((p) => p.role === 'rusher' && p.kind === 'run');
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
  const [box, W] = useWidth(640);
  const narrow = W < 520;
  const H = narrow ? 150 : 170, padL = narrow ? 28 : 34, padR = 10, padT = 12, padB = 24;
  let c = 0;
  const pts0 = [{ el: 0, v: 0, td: false }, ...plays.map((p) => ({ el: p.el, v: (c += p.pts), td: p.td }))];
  const last = pts0.at(-1)!;
  const rawMax = Math.max(5, ...pts0.map((p) => p.v));
  const step = rawMax > 30 ? 10 : 5;
  const maxV = Math.ceil(rawMax / step) * step, minV = Math.min(0, ...pts0.map((p) => p.v));
  const X = (e: number) => padL + e * (W - padL - padR);
  const Y = (v: number) => padT + (H - padT - padB) * (1 - (v - minV) / (maxV - minV));
  let d = `M${X(0)},${Y(0)}`;
  for (const p of pts0.slice(1)) d += ` H${X(p.el)} V${Y(p.v)}`;
  d += ` H${X(Math.max(last.el, 0))}`;
  const ticks: number[] = [];
  for (let t = Math.ceil(minV / step) * step; t <= maxV; t += step) ticks.push(t);
  return (
    <div ref={box}><svg viewBox={`0 0 ${W} ${H}`} class="gv-chart" role="img" aria-label="Fantasy points through the game">
      {[0.25, 0.5, 0.75].map((q) => <line key={q} x1={X(q)} x2={X(q)} y1={padT} y2={H - padB} stroke="var(--line)" />)}
      {ticks.map((t) => <g key={t}><line x1={padL} x2={W - padR} y1={Y(t)} y2={Y(t)} stroke="var(--line)" stroke-dasharray="2 4" /><text x={padL - 6} y={Y(t) + 4} text-anchor="end" class="pl-axis">{t}</text></g>)}
      {['Q1', 'Q2', 'Q3', 'Q4'].map((q, i) => <text key={q} x={X(i * 0.25 + 0.125)} y={H - 6} text-anchor="middle" class="pl-axis">{q}</text>)}
      <path d={d} fill="none" stroke="var(--accent)" stroke-width={2.5} stroke-linejoin="round" />
      {pts0.filter((p) => p.td).map((p, k) => <circle key={k} cx={X(p.el)} cy={Y(p.v)} r={5} fill="#f5b83d" stroke="var(--card)" stroke-width={2} />)}
      {pts0.length > 1 && <text x={Math.max(padL + 20, X(last.el) - 6)} y={Y(last.v) - 7 < padT + 12 ? Y(last.v) + 16 : Y(last.v) - 7} text-anchor="end" class="pl-axis" font-weight={700}>{pts(last.v)}</text>}
    </svg></div>
  );
}

const KIND_COLOR: Record<string, string> = { run: '#0aac23', catch: '#338ced', inc: '#7d8899', int: '#eb6263', sack: '#e76624', td: '#f5b83d' };

/**
 * Field chart: every play drawn from the line of scrimmage to where it ended, offense moving right. Plays sit in three
 * lanes (left, middle, right, from ESPN's description) and each play gets its own row in its lane, in game order, so
 * nothing overlaps. A QB's throws can be shown on their own (passes) or with his runs.
 */
function Field({ plays }: { plays: GamePlay[] }) {
  const all = plays.filter((p) => ['run', 'catch', 'inc', 'int', 'sack'].includes(p.kind) && p.role !== 'fumble');
  const passer = all.some((p) => p.role === 'passer');
  const hasRuns = all.some((p) => p.role === 'rusher');
  const [show, setShow] = useState<'all' | 'pass' | 'run'>('all');
  const [hover, setHover] = useState<number | null>(null);
  // Drawn at the card's real width, so labels and lines stay readable on a phone instead of shrinking.
  const [box, W] = useWidth(720);
  const narrow = W < 520;
  const drawn = all.filter((p) => show === 'all' || (show === 'run' ? p.role === 'rusher' : p.role !== 'rusher'));
  const kindOf = (p: GamePlay) => (p.td && p.kind !== 'int' ? 'td' : p.kind);

  // Rows: each lane stacks its plays in game order.
  const lanes: Record<GamePlay['side'], number[]> = { L: [], M: [], R: [] };
  drawn.forEach((p, k) => lanes[p.side].push(k));
  const ROW = narrow ? 10 : 11, PAD = 14, TOP = 24;
  const bandH = (n: number) => Math.max(46, n * ROW + 2 * PAD - ROW);
  const bands = (['L', 'M', 'R'] as const).map((side) => ({ side, h: bandH(lanes[side].length) }));
  let acc = TOP;
  const bandTop: Record<string, number> = {};
  for (const b of bands) { bandTop[b.side] = acc; acc += b.h; }
  const H = acc + 6, ez = narrow ? 36 : 60, yd = (W - 2 * ez) / 100;
  const X = (toGo: number) => ez + (100 - toGo) * yd;
  const yOf = (k: number) => {
    const p = drawn[k], list = lanes[p.side], i = list.indexOf(k);
    const h = bandH(list.length), used = (list.length - 1) * ROW;
    return bandTop[p.side] + (h - used) / 2 + i * ROW;
  };
  const present = new Set(drawn.map(kindOf));
  const label: Record<string, string> = { run: 'run', catch: passer ? 'completion' : 'catch', inc: 'incomplete', int: 'interception', sack: 'sack', td: 'touchdown' };
  const h = hover != null ? drawn[hover] : null;

  return (
    <div class="gv-field-wrap" ref={box}>
      {passer && hasRuns && (
        <div class="gv-chips">
          {(['all', 'pass', 'run'] as const).map((k) => (
            <button key={k} aria-pressed={show === k} class={show === k ? 'active' : ''} onClick={() => { setShow(k); setHover(null); }}>{k === 'all' ? 'All plays' : k === 'pass' ? 'Passes' : 'Runs'}</button>
          ))}
        </div>
      )}
      <svg viewBox={`0 0 ${W} ${H}`} class="gv-field" role="img" aria-label="Field chart of his plays" onMouseLeave={() => setHover(null)}>
        <rect x={0} y={0} width={W} height={H} rx={10} fill="#123222" />
        <rect x={0} y={0} width={ez} height={H} fill="#0e281b" />
        <rect x={W - ez} y={0} width={ez} height={H} fill="#0e281b" />
        {Array.from({ length: 11 }, (_, k) => k * 10).map((y) => (
          <g key={y}>
            <line x1={X(100 - y)} x2={X(100 - y)} y1={0} y2={H} stroke="rgba(255,255,255,0.16)" />
            {y > 0 && y < 100 && (!narrow || y % 20 === 0) && <text x={X(100 - y)} y={16} text-anchor="middle" class="gv-yard">{y <= 50 ? y : 100 - y}</text>}
          </g>
        ))}
        {bands.slice(1).map((b) => <line key={b.side} x1={ez} x2={W - ez} y1={bandTop[b.side]} y2={bandTop[b.side]} stroke="rgba(255,255,255,0.12)" stroke-dasharray="3 6" />)}
        {bands.map((b) => <text key={b.side} x={ez / 2} y={bandTop[b.side] + b.h / 2 + 4} text-anchor="middle" class="gv-lane">{b.side === 'L' ? (narrow ? 'L' : 'LEFT') : b.side === 'M' ? (narrow ? 'M' : 'MID') : (narrow ? 'R' : 'RIGHT')}</text>)}
        <text x={W - ez / 2} y={H / 2} text-anchor="middle" class="gv-yard" transform={`rotate(90 ${W - ez / 2} ${H / 2})`}>END ZONE</text>
        {drawn.map((p, k) => {
          const y0 = yOf(k);
          const start = X(p.los);
          const reach = p.kind === 'inc' || p.kind === 'int' ? (p.deep ? 22 : 8) : p.yds;
          const end = X(Math.max(0, Math.min(100, p.los - reach)));
          const c = KIND_COLOR[kindOf(p)];
          const dim = hover != null && hover !== k;
          return (
            <g key={k} opacity={dim ? 0.2 : 1} onMouseEnter={() => setHover(k)} onClick={() => setHover(k)} style={{ cursor: 'pointer' }}>
              <line x1={Math.min(start, end) - 4} x2={Math.max(start, end) + 4} y1={y0} y2={y0} stroke="transparent" stroke-width={ROW} />
              <line x1={start} x2={Math.abs(end - start) < 3 ? start + (end < start ? -3 : 3) : end} y1={y0} y2={y0} stroke={c} stroke-width={hover === k ? 4 : 3} stroke-linecap="round" stroke-dasharray={p.kind === 'inc' ? '4 4' : undefined} />
              {p.kind === 'int' ? <text x={end} y={y0 + 5} text-anchor="middle" fill={c} font-size={15} font-weight={800}>×</text>
                : <circle cx={end} cy={y0} r={kindOf(p) === 'td' ? 5 : 3.5} fill={c} stroke="#123222" stroke-width={1.5} />}
              <circle cx={start} cy={y0} r={Math.abs(end - start) < 3 ? 1.8 : 2.5} fill="#e8edf3" />
            </g>
          );
        })}
      </svg>
      <div class="gv-legend small">
        {(['run', 'catch', 'inc', 'int', 'sack', 'td'] as const).filter((k) => present.has(k)).map((k) => <span key={k}><i style={{ background: KIND_COLOR[k] }} />{label[k]}</span>)}
        <span><i class="los" />line of scrimmage</span>
      </div>
      <div class="muted small pl-dist-note gv-desc">{h ? <><b>Q{h.q} {h.clk}</b> · {h.text}</> : 'Tap or hover a play for its description.'}</div>
    </div>
  );
}

function Tiles({ tiles }: { tiles: [string, string][] }) {
  return <div class="pl-tiles">{tiles.map(([v, l]) => <div key={l}><span class="stat">{v}</span><span class="muted small">{l}</span></div>)}</div>;
}

function KickerStats({ plays }: { plays: GamePlay[] }) {
  const fg = plays.filter((p) => p.kind === 'fg'), xp = plays.filter((p) => p.kind === 'xp');
  const made = fg.filter((p) => p.good);
  return <Tiles tiles={[
    [`${made.length}/${fg.length}`, 'field goals'], [made.length ? `${Math.max(...made.map((p) => p.yds))}` : '–', 'longest'],
    [`${xp.filter((p) => p.good).length}/${xp.length}`, 'extra points'], [pts(plays.reduce((a, p) => a + p.pts, 0)), 'fantasy points'],
  ]} />;
}

/** Field goals as kicks toward the posts: one row each, in game order; made in green, misses in red toward the side they missed. */
function Kicks({ plays }: { plays: GamePlay[] }) {
  const fg = plays.filter((p) => p.kind === 'fg');
  const xp = plays.filter((p) => p.kind === 'xp');
  const [hover, setHover] = useState<number | null>(null);
  const [box, W] = useWidth(720);
  const narrow = W < 520;
  const ROW = narrow ? 20 : 22, TOP = 30, H = TOP + Math.max(2, fg.length) * ROW + 12;
  // Distance from the goal posts, 0 at the right edge (the back of the end zone) to 70 yards at the left.
  const maxD = Math.max(60, ...fg.map((p) => p.yds + 5));
  const post = W - (narrow ? 18 : 28);
  const X = (d: number) => post - (d / maxD) * (post - 12);
  const h = hover != null ? fg[hover] : null;
  return (
    <div class="gv-field-wrap" ref={box}>
      {fg.length > 0 ? (
        <svg viewBox={`0 0 ${W} ${H}`} class="gv-field" role="img" aria-label="Field goal chart" onMouseLeave={() => setHover(null)}>
          <rect x={0} y={0} width={W} height={H} rx={10} fill="#123222" />
          <rect x={X(10)} y={0} width={post - X(10)} height={H} fill="#0e281b" />
          {Array.from({ length: Math.floor(maxD / 10) + 1 }, (_, k) => k * 10).filter((d) => d >= 10).map((d) => (
            <g key={d}>
              <line x1={X(d)} x2={X(d)} y1={0} y2={H} stroke="rgba(255,255,255,0.16)" />
              {X(d) > 26 && <text x={X(d)} y={18} text-anchor="middle" class="gv-yard">{d}</text>}
            </g>
          ))}
          {post - X(10) > 40 && <text x={(X(10) + post) / 2} y={18} text-anchor="middle" class="gv-yard" font-size={9}>{narrow ? 'EZ' : 'END ZONE'}</text>}
          <line x1={post} x2={post} y1={TOP - 6} y2={H - 6} stroke="#f2b84b" stroke-width={3} stroke-linecap="round" />
          <line x1={post - 6} x2={post + 6} y1={TOP - 6} y2={TOP - 6} stroke="#f2b84b" stroke-width={2} stroke-linecap="round" />
          {fg.map((p, k) => {
            const y = TOP + k * ROW + ROW / 2;
            const miss = !p.good;
            // A miss: straight to just short of the posts, then off to the side it missed (or short of the posts).
            const wide = p.side === 'L' ? -8 : p.side === 'R' ? 8 : 0;
            const endY = miss ? y + wide : y;
            const endX = miss && !wide ? X(Math.min(p.yds, 14)) : miss ? post + 6 : post;
            const bend = miss && wide ? post - 10 : endX;
            const c = miss ? '#eb6263' : '#0aac23';
            return (
              <g key={k} opacity={hover != null && hover !== k ? 0.25 : 1} onMouseEnter={() => setHover(k)} onClick={() => setHover(k)} style={{ cursor: 'pointer' }}>
                <rect x={0} y={y - ROW / 2} width={W} height={ROW} fill="transparent" />
                <polyline points={`${X(p.yds)},${y} ${bend},${y} ${endX},${endY}`} fill="none" stroke={c} stroke-width={hover === k ? 4 : 3} stroke-dasharray={miss ? '4 4' : undefined} stroke-linecap="round" stroke-linejoin="round" />
                <circle cx={X(p.yds)} cy={y} r={2.5} fill="#e8edf3" />
                {miss ? <text x={endX} y={endY + 5} text-anchor="middle" fill={c} font-size={15} font-weight={800}>×</text> : <circle cx={endX} cy={endY} r={3.5} fill={c} stroke="#123222" stroke-width={1.5} />}
                <text x={X(p.yds) - 6} y={y + 4} text-anchor="end" class="gv-kick">{p.yds}</text>
              </g>
            );
          })}
        </svg>
      ) : <p class="muted small">No field goal tries yet.</p>}
      {xp.length > 0 && (
        <div class="gv-xp small"><span class="muted">Extra points</span>{xp.map((p, k) => <span key={k} class={`gv-xpdot ${p.good ? 'up' : 'down'}`} title={`Q${p.q} ${p.clk}: ${p.good ? 'good' : 'missed'}`} />)}</div>
      )}
      <div class="gv-legend small"><span><i style={{ background: '#0aac23' }} />good</span><span><i style={{ background: '#eb6263' }} />missed</span><span><i class="los" />kicked from</span><span class="muted">distances are yards to the posts</span></div>
      <div class="muted small pl-dist-note gv-desc">{h ? <><b>Q{h.q} {h.clk}</b> · {h.text}</> : 'Tap or hover a kick for its description.'}</div>
    </div>
  );
}

function DefenseStats({ plays, d }: { plays: GamePlay[]; d: DefenseGame }) {
  const n = (k: string) => plays.filter((p) => p.kind === k).length;
  const total = plays.reduce((a, p) => a + p.pts, 0) + d.tierPts.pa + d.tierPts.ya;
  const sg = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x)}`;
  return <Tiles tiles={[
    [String(n('sack')), 'sacks'], [String(n('int')), 'interceptions'], [String(n('fr')), 'fumbles recovered'], [String(n('td')), 'D/ST touchdowns'],
    [`${d.allowed}`, `points allowed (${sg(d.tierPts.pa)})`], [d.yards == null ? '–' : `${d.yards}`, d.yards == null ? 'yards allowed' : `yards allowed (${sg(d.tierPts.ya)})`], [pts(total), 'fantasy points'],
  ]} />;
}

const tierLabel = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x)}`;

/** Points allowed through the game, a step line over the league's tiers (each band labeled with its fantasy points). */
function PointsAllowed({ d }: { d: DefenseGame }) {
  const [box, W] = useWidth(640);
  const H = 240, padL = 34, padR = 44, padT = 10, padB = 24;
  const top = Math.max(35, Math.ceil((d.allowed + 8) / 7) * 7);
  const X = (e: number) => padL + e * (W - padL - padR);
  const Y = (v: number) => padT + (H - padT - padB) * (1 - v / top);
  const last = d.pa[d.pa.length - 1];
  let path = `M${X(0)},${Y(0)}`;
  for (const [el, v] of d.pa.slice(1)) path += ` H${X(el)} V${Y(v)}`;
  const nowEl = Math.max(last[0], 0.02);
  path += ` H${X(nowEl)}`;
  let lo = -0.5;
  const bands = d.paTiers.map(([hi, p]) => { const b = { lo, hi: Math.min(hi, top) + 0.5, p, cur: d.allowed > lo && d.allowed <= hi + 0.5 - 0.5 }; lo = hi + 0.5; return b; })
    .filter((b) => b.lo < top);
  return (
    <div ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} class="gv-chart" role="img" aria-label="Points allowed through the game">
        {bands.map((b, k) => (
          <g key={k}>
            <rect x={padL} width={W - padL - padR} y={Y(b.hi)} height={Math.max(0, Y(Math.max(0, b.lo)) - Y(b.hi))} fill={b.cur ? 'rgba(51,140,237,0.16)' : k % 2 ? 'rgba(255,255,255,0.025)' : 'transparent'} />
            {Y(Math.max(0, b.lo)) - Y(b.hi) >= 11 && <text x={W - padR + 6} y={Math.min(H - padB, Math.max(padT + 8, (Y(b.hi) + Y(Math.max(0, b.lo))) / 2 + 4))} class={`pl-axis ${b.p > 0 ? 'up' : b.p < 0 ? 'down' : ''}`}>{tierLabel(b.p)}</text>}
          </g>
        ))}
        {[0.25, 0.5, 0.75].map((q) => <line key={q} x1={X(q)} x2={X(q)} y1={padT} y2={H - padB} stroke="var(--line)" />)}
        {(() => { let prev = Infinity; return bands.map((b) => Math.max(0, Math.ceil(b.lo))).filter((t) => { if (t > top || prev - Y(t) < 10) return false; prev = Y(t); return true; }); })().map((t) => <text key={t} x={padL - 6} y={Y(t) + 4} text-anchor="end" class="pl-axis">{t}</text>)}
        {['Q1', 'Q2', 'Q3', 'Q4'].map((q, i) => <text key={q} x={X(i * 0.25 + 0.125)} y={H - 6} text-anchor="middle" class="pl-axis">{q}</text>)}
        <path d={path} fill="none" stroke="#eb6263" stroke-width={2.5} stroke-linejoin="round" />
        {d.pa.slice(1).map(([el, v], k) => <circle key={k} cx={X(el)} cy={Y(v)} r={3.5} fill="#eb6263" stroke="var(--card)" stroke-width={1.5} />)}
        <text x={X(nowEl) - 6} y={Y(last[1]) - 7} text-anchor="end" class="pl-axis" font-weight={700}>{last[1]}</text>
      </svg>
    </div>
  );
}

const DRIVE_COLOR = (r: string) => (/Interception|Fumble/i.test(r) ? '#0aac23' : /Touchdown/i.test(r) ? '#eb6263' : /Field Goal$|^FG$/i.test(r) && !/Missed|Blocked/i.test(r) ? '#f2b84b'
  : /Interception|Fumble|Downs|Safety|Blocked|Missed/i.test(r) ? '#0aac23' : '#7d8899');

/** The opponent's drives on the field (attacking right): one row each, colored by how it ended. */
function Drives({ d, plays }: { d: DefenseGame; plays: GamePlay[] }) {
  const [box, W] = useWidth(720);
  const [hover, setHover] = useState<number | null>(null);
  const narrow = W < 520;
  const ROW = 16, TOP = 26, H = TOP + Math.max(3, d.drives.length) * ROW + 8;
  const ez = narrow ? 24 : 40, lab = narrow ? 64 : 110, yd = (W - ez - lab - 8) / 100;
  const X = (toGo: number) => 8 + (100 - toGo) * yd;
  const goal = X(0);
  const marks = plays.filter((p) => ['sack', 'int', 'fr'].includes(p.kind));
  // Each sack or takeaway sits on the drive it happened in.
  const driveOf = (p: GamePlay) => d.drives.findIndex((x) => p.n != null && p.n >= x.n0 && p.n <= x.n1);
  // A drive that ended in a takeaway is drawn to where the ball changed hands.
  const lost = new Map<number, number>();
  for (const m of marks) if (m.kind !== 'sack') { const k = driveOf(m); if (k >= 0 && /Interception|Fumble/i.test(d.drives[k].result)) lost.set(k, m.los); }
  const h = hover != null ? d.drives[hover] : null;
  const short = (r: string) => (/Interception (Return )?Touchdown/i.test(r) ? 'Pick-six' : /Fumble (Return )?Touchdown/i.test(r) ? 'Fumble TD' : narrow ? r.replace('Touchdown', 'TD').replace('Field Goal', 'FG').replace('Interception', 'INT').replace('End of Half', 'Half').replace('End of Game', 'End').replace('Missed FG', 'Miss FG') : r);
  return (
    <div class="gv-field-wrap" ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} class="gv-field" role="img" aria-label="Opponent drives" onMouseLeave={() => setHover(null)}>
        <rect x={0} y={0} width={goal + ez} height={H} rx={10} fill="#123222" />
        <rect x={goal} y={0} width={ez} height={H} fill="#0e281b" />
        {Array.from({ length: 11 }, (_, k) => k * 10).map((y) => (
          <g key={y}>
            <line x1={X(100 - y)} x2={X(100 - y)} y1={0} y2={H} stroke="rgba(255,255,255,0.14)" />
            {y > 0 && y < 100 && (!narrow || y % 20 === 0) && <text x={X(100 - y)} y={16} text-anchor="middle" class="gv-yard">{y <= 50 ? y : 100 - y}</text>}
          </g>
        ))}
        {d.drives.map((x, k) => {
          const y = TOP + k * ROW + ROW / 2;
          const c = DRIVE_COLOR(x.result);
          const a = X(x.from), b = X(lost.get(k) ?? x.to);
          const sx = marks.filter((p) => p.kind === 'sack' && driveOf(p) === k).map((p) => X(p.los));
          return (
            <g key={k} opacity={hover != null && hover !== k ? 0.25 : 1} onMouseEnter={() => setHover(k)} onClick={() => setHover(k)} style={{ cursor: 'pointer' }}>
              <rect x={0} y={y - ROW / 2} width={W} height={ROW} fill="transparent" />
              {(() => { const far = Math.max(b, ...sx); return far - b >= 3 ? <line x1={b} x2={far} y1={y} y2={y} stroke={c} stroke-opacity={0.35} stroke-width={1.5} /> : null; })()}
              {Math.abs(b - a) >= 3 && <line x1={a} x2={b} y1={y} y2={y} stroke={c} stroke-width={hover === k ? 4 : 3} stroke-linecap="round" />}
              <circle cx={a} cy={y} r={2.5} fill="#e8edf3" />
              {/Interception|Fumble/i.test(x.result) ? <text x={b} y={y + 5} text-anchor="middle" fill={c} font-size={15} font-weight={800}>×</text>
                : Math.abs(b - a) >= 3 && <circle cx={b} cy={y} r={/Touchdown/i.test(x.result) ? 5 : 3.5} fill={c} stroke="#123222" stroke-width={1.5} />}
              {sx.map((x1, i) => <line key={`s${i}`} x1={x1} x2={x1} y1={y - 5} y2={y + 5} stroke="#e76624" stroke-width={2.5} stroke-linecap="round" />)}
              <text x={goal + ez + 6} y={y + 4} class="gv-drv">{short(x.result)}{x.pts && !/Interception|Fumble/i.test(x.result) ? <tspan fill={c} font-weight={800}>{` ${x.pts}`}</tspan> : ''}</text>
            </g>
          );
        })}
      </svg>
      <div class="gv-legend small">
        <span><i style={{ background: '#eb6263' }} />touchdown</span><span><i style={{ background: '#f2b84b' }} />field goal</span>
        <span><b class="up">×</b> takeaway</span><span><i style={{ background: '#0aac23' }} />stop on downs or missed FG</span><span><i style={{ background: '#7d8899' }} />punt or end of half</span>
        <span><i style={{ background: '#e76624', width: '3px', borderRadius: '1px' }} />sack</span><span><i class="los" />drive start</span>
      </div>
      <div class="muted small pl-dist-note gv-desc">{h ? <><b>Q{h.q} {h.clk}</b> · {h.result} · started at {h.from > 50 ? `own ${100 - h.from}` : h.from === 50 ? 'midfield' : `the ${h.from}`}{h.pts ? ` · ${h.pts} points` : ''}</> : 'Tap or hover a drive for details.'}</div>
    </div>
  );
}
