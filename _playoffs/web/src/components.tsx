import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { espnTotal, kickoff, pct, pctRest, pts, useFollow, type LeagueState, type Matchup, type Team } from './lib';
import type { PlayerLine, TeamBox } from '../../server/src/types';

/** Categorical colors (dark-surface steps), assigned by playoff seed so a team keeps its color everywhere. */
export const SERIES = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#d0d6dd', '#9887ef', '#eb6263'];
export const seedColor = (t: Team | undefined) => SERIES[((t?.seed ?? 1) - 1) % SERIES.length];

export function TeamLogo({ team, size = 40 }: { team?: Team; size?: number }) {
  const [broken, setBroken] = useState(false);
  const initials = (team?.abbrev || team?.name || '?').slice(0, 3).toUpperCase();
  if (!team?.logo || broken) {
    return (
      <span class="logo logo-fallback" style={{ width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.32)}px`, background: seedColor(team) }}>
        {initials}
      </span>
    );
  }
  return <img class="logo" src={team.logo} width={size} height={size} alt="" loading="lazy" onError={() => setBroken(true)} />;
}

export function TeamName({ team, link = true }: { team?: Team; link?: boolean }) {
  const you = useFollow();
  if (!team) return <span class="muted">TBD</span>;
  const cls = team.id === you ? 'you' : '';
  return link ? <a class={`team-link ${cls}`} href={`#/team/${team.id}`}>{team.name}</a> : <span class={cls}>{team.name}</span>;
}

export function Headshot({ p, size = 44 }: { p: PlayerLine; size?: number }) {
  const [broken, setBroken] = useState(false);
  const dst = p.pos === 'D/ST';
  const badge = Math.round(size * 0.42);
  return (
    <span class="headshot" style={{ width: `${size}px`, height: `${size}px` }}>
      <span class="headshot-img">
        {p.headshot && !broken ? (
          <img src={p.headshot} width={size} height={size} alt="" loading="lazy" onError={() => setBroken(true)} class={dst ? 'dst' : ''} />
        ) : (
          <span class="headshot-fallback" style={{ fontSize: `${Math.round(size * 0.34)}px` }}>{p.name.split(' ').map((w) => w[0]).join('').slice(0, 2)}</span>
        )}
      </span>
      {p.teamLogo && !dst && <img class="headshot-team" src={p.teamLogo} width={badge} height={badge} alt="" loading="lazy" />}
    </span>
  );
}

export function Section({ title, sub, children, id }: { title: string; sub?: string; children: ComponentChildren; id?: string }) {
  return (
    <section class="section" id={id}>
      <header class="section-head">
        <h2>{title}</h2>
        {sub && <p class="sub">{sub}</p>}
      </header>
      {children}
    </section>
  );
}

/** Single magnitude bar, 0-1. */
export function Bar({ value, color = 'var(--accent)', label }: { value: number; color?: string; label?: string }) {
  return (
    <div class="bar" title={label}>
      <div class="bar-fill" style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, background: color }} />
    </div>
  );
}

/** Two-sided win probability bar. */
export function SplitBar({ left, leftColor = 'var(--text)', rightColor = 'var(--card-3)' }: { left: number; leftColor?: string; rightColor?: string }) {
  const l = Math.max(0, Math.min(1, left)) * 100;
  return (
    <div class="split" role="img" aria-label={`${l.toFixed(0)}% vs ${(100 - l).toFixed(0)}%`}>
      <div style={{ width: `${l}%`, background: leftColor }} />
      <div style={{ width: `${100 - l}%`, background: rightColor }} />
    </div>
  );
}

export function StatusPill({ m }: { m: Matchup }) {
  if (m.status === 'live') return <span class="pill live"><span class="dot" />Live</span>;
  if (m.status === 'final') return <span class="pill">Final</span>;
  return <span class="pill">{m.isEstimated ? 'Projected' : 'Upcoming'}</span>;
}

export function MatchupCard({ m, teams, compact, href, records }: { m: Matchup; teams: Map<number, Team>; compact?: boolean; href?: string; records?: Record<number, [number, number, number]> | null }) {
  const you = useFollow();
  const a = teams.get(m.homeId);
  const b = m.awayId != null ? teams.get(m.awayId) : undefined;
  const p = m.homeWinProb ?? 0.5;
  const showPts = m.status !== 'upcoming';
  const boxA = m.boxes?.[m.homeId]?.at(-1);
  const boxB = m.awayId != null ? m.boxes?.[m.awayId]?.at(-1) : undefined;
  const side = (t: Team | undefined, score: number, proj: number, prob: number, box: TeamBox | undefined, won: boolean, align: 'l' | 'r', espn: number | null) => (
    <div class={`mc-side ${align} ${m.status === 'final' && !won ? 'lost' : ''}`}>
      <TeamLogo team={t} size={compact ? 40 : 52} />
      <div class="mc-team">
        <div class={`mc-name ${t && t.id === you ? 'you' : ''}`}>{t?.name ?? 'TBD'}</div>
        <div class="mc-meta">{!t ? '' : records !== undefined ? (records?.[t.id] ? `${records[t.id][0]}-${records[t.id][1]}${records[t.id][2] ? `-${records[t.id][2]}` : ''} after this week` : '') : `#${t.seed} seed · ${t.wins}-${t.losses}`}</div>
      </div>
      <div class="mc-score">
        <div class="big">{showPts ? pts(score) : pts(proj)}</div>
        {m.status !== 'final' && <div class="mc-meta">{showPts ? <span>Projected {pts(proj)}</span> : <span>projected</span>}{espn != null && <span class="nowrap"> · ESPN {pts(espn)}</span>}</div>}
        {box && m.status === 'live' && <div class="mc-meta">{box.playersLive + box.playersLeft > 0 ? `${box.playersLive + box.playersLeft} left to play` : 'all done'}</div>}
      </div>
    </div>
  );
  return (
    <a class={`card matchup-card ${compact ? 'compact' : ''} ${you != null && (m.homeId === you || m.awayId === you) ? 'mine' : ''}`} href={href ?? (m.id.startsWith('tb-') ? '#/toilet' : `#/game/${m.id}`)}>
      <div class="mc-top">
        <span class="eyebrow">{m.label}</span>
        <StatusPill m={m} />
      </div>
      {side(a, m.homePoints, m.homeProjected, p, boxA, m.winnerId === m.homeId, 'l', espnTotal(m, m.homeId))}
      {side(b, m.awayPoints, m.awayProjected, 1 - p, boxB, m.winnerId === m.awayId, 'r', espnTotal(m, m.awayId))}
      {m.homeWinProb != null && (
        <div class="mc-prob">
          <span>{pct(p)}</span>
          <SplitBar left={p} leftColor={m.homeId === you ? 'var(--you)' : p >= 0.5 ? 'var(--text)' : 'var(--card-3)'} rightColor={m.awayId === you ? 'var(--you)' : p < 0.5 ? 'var(--text)' : 'var(--card-3)'} />
          <span>{pctRest(p)}</span>
        </div>
      )}
      {!compact && boxA && boxB && <TopPerformers boxes={[boxA, boxB]} />}
    </a>
  );
}

function TopPerformers({ boxes }: { boxes: TeamBox[] }) {
  const top = boxes
    .flatMap((b) => b.starters)
    .filter((p) => p.game.state === 'live' || p.game.state === 'final')
    .sort((x, y) => y.points - x.points)
    .slice(0, 3);
  if (!top.length) return null;
  return (
    <div class="top-perf">
      {top.map((p) => (
        <div class="tp" key={p.id}>
          <Headshot p={p} size={36} />
          <div>
            <div class="tp-name">{p.name}</div>
            <div class="mc-meta">{pts(p.points)} pts</div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function GameStatus({ p }: { p: PlayerLine }) {
  const g = p.game;
  if (g.state === 'live') return <span class="gs live">{g.detail || 'In progress'}</span>;
  if (g.state === 'final') return <span class="gs">{g.detail || 'Final'}</span>;
  if (g.state === 'bye') return <span class="gs warn">BYE</span>;
  if (g.state === 'pre' && g.kickoff) return <span class="gs">{kickoff(g.kickoff)}</span>;
  return <span class="gs warn">No game</span>;
}

/** Tracks an element's content width; pass the returned callback as the element's ref. */
function useWidth(initial: number) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(initial);
  useLayoutEffect(() => {
    if (!el) return;
    setWidth(Math.round(el.getBoundingClientRect().width) || initial);
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width] as const;
}

const truncate = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

/** Minimal multi-line chart in SVG with a hover crosshair. Wide charts get end labels; narrow ones a legend. */
/**
 * Time axis that gives NFL game windows most of the width: game time runs at full speed, while each quiet
 * stretch between windows is squeezed to a short gap (15–90 minutes' worth), so a quiet Tuesday doesn't
 * flatten the chart. Returns a map from real time to [0, 1] and the windows that fall in range.
 */
function timeWarp(t0: number, t1: number, windows: [number, number][] = []) {
  const inRange = windows.filter(([a, b]) => b > t0 && a < t1).map(([a, b]) => [Math.max(a, t0), Math.min(b, t1)] as [number, number]);
  if (!inRange.length) return { u: (t: number) => (t - t0) / Math.max(1, t1 - t0), bands: [] as [number, number][] };
  const idle = (gap: number) => Math.min(90 * 60_000, Math.max(15 * 60_000, gap * 0.03));
  // Breakpoints: [real time, warped time].
  const pts: [number, number][] = [[t0, 0]];
  let cur = t0, acc = 0;
  for (const [a, b] of inRange) {
    if (a > cur) { acc += idle(a - cur); pts.push([a, acc]); }
    acc += b - Math.max(a, cur); pts.push([b, acc]);
    cur = b;
  }
  if (t1 > cur) { acc += idle(t1 - cur); pts.push([t1, acc]); }
  const total = Math.max(1, acc);
  const u = (t: number) => {
    if (t <= pts[0][0]) return 0;
    for (let i = 1; i < pts.length; i++) {
      const [ra, wa] = pts[i - 1], [rb, wb] = pts[i];
      if (t <= rb) return (wa + ((t - ra) / Math.max(1, rb - ra)) * (wb - wa)) / total;
    }
    return 1;
  };
  return { u, bands: inRange };
}

/** A series' value at time t: its point there, else its last point before (series sampled at different times). */
const atOrBefore = (pts: { t: number; v: number }[], t: number) => {
  let hit: { t: number; v: number } | undefined;
  for (const p of pts) { if (p.t > t) break; hit = p; }
  return hit;
};

export function LineChart({
  series, height = 260, yMax = 1, format = (v: number) => pct(v), markers = [], windows,
}: {
  /** NFL game windows; when given, game time gets most of the width and is shaded. */
  windows?: [number, number][];
  series: { name: string; color: string; points: { t: number; v: number }[] }[];
  height?: number; yMax?: number; format?: (v: number) => string;
  /** Numbered markers (e.g. big swings), labelled in a list below the chart; color defaults to the first series'. */
  markers?: { t: number; v: number; label: string; color?: string }[];
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [ref, width] = useWidth(720);
  const all = series.flatMap((s) => s.points);
  if (new Set(all.map((p) => p.t)).size < 2) return <p class="muted small">The chart fills in as results come in. One point is recorded every refresh while odds move.</p>;

  const W = Math.max(240, width);
  const wide = W >= 560;
  const labelChars = W >= 900 ? 22 : 16;
  const H = wide ? height : Math.round(height * 0.8);
  const padL = 40, padR = wide ? labelChars * 7 + 52 : 12, padT = 12, padB = 26;
  const t0 = Math.min(...all.map((p) => p.t)), t1 = Math.max(...all.map((p) => p.t));
  const warp = timeWarp(t0, t1, windows);
  const x = (t: number) => padL + warp.u(t) * (W - padL - padR);
  const y = (v: number) => padT + (1 - v / yMax) * (H - padT - padB);
  const times = [...new Set(all.map((p) => p.t))].sort((a, b) => a - b);
  const ht = hover != null ? times[hover] : null;
  // Round gridlines (10%, 20%...) rather than quarters of yMax, which would label 37.5% as "38%".
  const step = (yMax > 1 ? [5, 10, 20, 25, 50, 100] : [0.025, 0.05, 0.1, 0.2, 0.25]).find((x) => yMax / x <= 5.0001) ?? yMax / 4;
  const ticks = Array.from({ length: Math.floor(yMax / step + 1e-6) + 1 }, (_, i) => i * step);
  const last = series.map((s) => ({ s, v: s.points.at(-1)?.v ?? 0 })).sort((a, b) => b.v - a.v);

  // End labels, nudged apart vertically and kept inside the plot.
  const gap = 15;
  const ends = last.map((e) => ({ ...e, y: y(e.v) }));
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + gap);
  const overflow = (ends.at(-1)?.y ?? 0) - (H - padB);
  if (overflow > 0) {
    ends[ends.length - 1].y -= overflow;
    for (let i = ends.length - 2; i >= 0; i--) ends[i].y = Math.min(ends[i].y, ends[i + 1].y - gap);
  }

  const sameDay = new Date(t0).toDateString() === new Date(t1).toDateString();
  const fmtDay = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const fmtClock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const fmtTime = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const startLabel = sameDay ? (wide ? fmtTime(t0) : fmtClock(t0)) : fmtDay(t0);
  const endLabel = sameDay ? fmtClock(t1) : wide ? fmtTime(t1) : fmtDay(t1);
  const onMove = (e: PointerEvent) => {
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = 0;
    times.forEach((t, i) => { if (Math.abs(x(t) - px) < Math.abs(x(times[best]) - px)) best = i; });
    setHover(best);
  };
  const tipLeft = ht != null && x(ht) > (W - padR + padL) / 2;

  return (
    <div class="chart-wrap">
      <div ref={ref} class="chart-box">
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} class="chart" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} class="grid" />
              <text x={padL - 6} y={y(v) + 4} class="axis" text-anchor="end">{format(v)}</text>
            </g>
          ))}
          {warp.bands.map(([a, b]) => {
            const xa = x(a), xb = x(b);
            const day = new Date(a).toLocaleDateString(undefined, { weekday: 'short' });
            return (
              <g key={a}>
                <rect x={xa} y={padT} width={Math.max(1, xb - xa)} height={H - padT - padB} class="game-band" />
                {xb - xa > 30 && <text x={(xa + xb) / 2} y={padT + 12} class="axis band-label" text-anchor="middle">{day}</text>}
              </g>
            );
          })}
          <text x={padL} y={H - 6} class="axis">{startLabel}</text>
          <text x={W - padR} y={H - 6} class="axis" text-anchor="end">{endLabel}</text>
          {series.map((s) => (
            <path key={s.name} fill="none" stroke={s.color} stroke-width={2} stroke-linejoin="round" stroke-linecap="round"
              d={s.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('')} />
          ))}
          {wide && ends.map((e) => (
            <g key={e.s.name} class="end-label">
              <circle cx={W - padR + 12} cy={e.y} r={4} fill={e.s.color} />
              <text x={W - padR + 22} y={e.y + 4}>
                {truncate(e.s.name, labelChars)} <tspan class="end-val">{format(e.v)}</tspan>
                <title>{e.s.name}</title>
              </text>
            </g>
          ))}
          {(() => {
            // Smaller on phones, and markers that would overlap are stacked so each number stays readable.
            const r = width < 560 ? 7 : 9;
            const placed: { cx: number; cy: number }[] = [];
            return markers.map((m, i) => {
              const cx = x(m.t);
              let cy = y(m.v);
              for (let k = 0; k < 6 && placed.some((p) => Math.abs(p.cx - cx) < 2 * r && Math.abs(p.cy - cy) < 2 * r); k++) cy += cy > H / 2 ? -2 * r : 2 * r;
              placed.push({ cx, cy });
              return (
                <g key={i} class="marker">
                  <circle cx={cx} cy={cy} r={r} fill="var(--card)" stroke={m.color ?? series[0]?.color} stroke-width={2} />
                  <text x={cx} y={cy + (r > 8 ? 4 : 3.5)} text-anchor="middle" font-size={r > 8 ? undefined : 10}>{i + 1}</text>
                  <title>{m.label}</title>
                </g>
              );
            });
          })()}
          {ht != null && (
            <g>
              <line x1={x(ht)} x2={x(ht)} y1={padT} y2={H - padB} class="crosshair" />
              {series.map((s) => {
                const p = atOrBefore(s.points, ht);
                return p ? <circle key={s.name} cx={x(p.t)} cy={y(p.v)} r={4} fill={s.color} stroke="var(--card)" stroke-width={2} /> : null;
              })}
            </g>
          )}
        </svg>
        {ht != null && (
          <div class="tooltip" style={tipLeft ? { right: `${W - x(ht) + 12}px` } : { left: `${x(ht) + 12}px` }}>
            <div class="tt-head">{new Date(ht).toLocaleString(undefined, sameDay ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>
            {series
              .map((s) => ({ s, p: atOrBefore(s.points, ht) }))
              .filter((r) => r.p)
              .sort((a, b) => b.p!.v - a.p!.v)
              .map(({ s, p }) => (
                <div key={s.name} class="tt-row"><i style={{ background: s.color }} /><span>{s.name}</span><b>{format(p!.v)}</b></div>
              ))}
          </div>
        )}
      </div>
      {warp.bands.length > 0 && <p class="chart-note muted small">Shaded: NFL games in progress. Quiet stretches between games are squeezed.</p>}
      {!wide && (
        <ul class="chart-legend">
          {last.map(({ s, v }) => (
            <li key={s.name}><i style={{ background: s.color }} /><span>{s.name}</span><b>{format(v)}</b></li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Empty({ children }: { children: ComponentChildren }) {
  return <p class="muted small">{children}</p>;
}

export const byId = (s: LeagueState) => new Map(s.teams.map((t) => [t.id, t]));

// Share pages (s/<slug>.html) exist for what the build drew a preview card for; data/share.json lists them.
let shareIndex: Promise<Record<string, string>> | null = null;
// Always the Pages copy: it lists the share pages that Pages itself is serving.
const loadShares = () => (shareIndex ??= fetch(`data/share.json?v=${Math.floor(Date.now() / 300_000)}`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})));

/**
 * Shares a link whose preview shows this item (falls back to the current page's link). Uses the phone's share sheet
 * where there is one, else copies the link.
 */
export function ShareButton({ slug, title, label = 'Share', hash }: { slug: string; title?: string; label?: string; hash?: string }) {
  const [has, setHas] = useState(false);
  const [done, setDone] = useState('');
  useEffect(() => { let alive = true; loadShares().then((x) => alive && setHas(Object.prototype.hasOwnProperty.call(x, slug))); return () => { alive = false; }; }, [slug]);
  const go = async (e: Event) => {
    e.preventDefault(); e.stopPropagation();
    const base = location.href.split('#')[0].replace(/[^/]*$/, '');
    // Without a share page, the current page (minus any shared-item segment, which may name a different item).
    const here = location.href.replace(/(#\/(?:plays|season\/(?!calc)[a-z]+))\/[a-z0-9-]+$/, '$1');
    const url = has && /^[a-z0-9-]+$/.test(slug) ? `${base}s/${slug}.html${hash && /^#\/[\w/,-]*$/.test(hash) ? hash : ''}` : here;
    try {
      if (navigator.share) { await navigator.share({ url, title }); return; }
      await navigator.clipboard.writeText(url);
      setDone('Link copied');
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setDone('Couldn\'t copy');
    }
    setTimeout(() => setDone(''), 2000);
  };
  return <button type="button" class="share-btn" data-share={slug} onClick={go} title="Share a link with its own preview">{done || label}</button>;
}
