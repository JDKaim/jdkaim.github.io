import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { kickoff, pct, pts, type LeagueState, type Matchup, type Team } from './lib';
import type { PlayerLine, TeamBox } from '../../server/src/types';

/** Categorical colors (dark-surface steps), assigned by playoff seed so a team keeps its color everywhere. */
export const SERIES = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
export const seedColor = (t: Team | undefined) => SERIES[((t?.seed ?? 1) - 1) % SERIES.length];

export function TeamLogo({ team, size = 40 }: { team?: Team; size?: number }) {
  const [broken, setBroken] = useState(false);
  const initials = (team?.abbrev || team?.name || '?').slice(0, 3).toUpperCase();
  if (!team?.logo || broken) {
    return (
      <span class="logo logo-fallback" style={{ width: size, height: size, fontSize: size * 0.32, background: seedColor(team) }}>
        {initials}
      </span>
    );
  }
  return <img class="logo" src={team.logo} width={size} height={size} alt="" loading="lazy" onError={() => setBroken(true)} />;
}

export function TeamName({ team, link = true }: { team?: Team; link?: boolean }) {
  if (!team) return <span class="muted">TBD</span>;
  return link ? <a class="team-link" href={`#/team/${team.id}`}>{team.name}</a> : <span>{team.name}</span>;
}

export function Headshot({ p, size = 44 }: { p: PlayerLine; size?: number }) {
  const [broken, setBroken] = useState(false);
  return (
    <span class="headshot" style={{ width: size, height: size }}>
      {!broken ? (
        <img src={p.headshot} alt="" loading="lazy" onError={() => setBroken(true)} class={p.pos === 'D/ST' ? 'dst' : ''} />
      ) : (
        <span class="headshot-fallback">{p.name.split(' ').map((w) => w[0]).join('').slice(0, 2)}</span>
      )}
      {p.teamLogo && p.pos !== 'D/ST' && <img class="headshot-team" src={p.teamLogo} alt="" loading="lazy" />}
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
export function SplitBar({ left, leftColor = 'var(--home)', rightColor = 'var(--away)' }: { left: number; leftColor?: string; rightColor?: string }) {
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

export function MatchupCard({ m, teams, compact }: { m: Matchup; teams: Map<number, Team>; compact?: boolean }) {
  const a = teams.get(m.homeId);
  const b = m.awayId != null ? teams.get(m.awayId) : undefined;
  const p = m.homeWinProb ?? 0.5;
  const showPts = m.status !== 'upcoming';
  const boxA = m.boxes?.[m.homeId]?.at(-1);
  const boxB = m.awayId != null ? m.boxes?.[m.awayId]?.at(-1) : undefined;
  const side = (t: Team | undefined, score: number, proj: number, prob: number, box: TeamBox | undefined, won: boolean, align: 'l' | 'r') => (
    <div class={`mc-side ${align} ${m.status === 'final' && !won ? 'lost' : ''}`}>
      <TeamLogo team={t} size={compact ? 40 : 52} />
      <div class="mc-team">
        <div class="mc-name">{t?.name ?? 'TBD'}</div>
        <div class="mc-meta">{t ? `#${t.seed} seed · ${t.wins}-${t.losses}` : ''}</div>
      </div>
      <div class="mc-score">
        <div class="big">{showPts ? pts(score) : pts(proj)}</div>
        <div class="mc-meta">{showPts ? `proj ${pts(proj)}` : 'projected'}</div>
        {box && m.status === 'live' && <div class="mc-meta">{box.playersLive} playing · {box.playersLeft} to go</div>}
      </div>
    </div>
  );
  return (
    <a class={`card matchup-card ${compact ? 'compact' : ''}`} href={m.id.startsWith('tb-') ? '#/toilet' : `#/game/${m.id}`}>
      <div class="mc-top">
        <span class="eyebrow">{m.label}</span>
        <StatusPill m={m} />
      </div>
      {side(a, m.homePoints, m.homeProjected, p, boxA, m.winnerId === m.homeId, 'l')}
      {side(b, m.awayPoints, m.awayProjected, 1 - p, boxB, m.winnerId === m.awayId, 'r')}
      {m.homeWinProb != null && (
        <div class="mc-prob">
          <span>{pct(p)}</span>
          <SplitBar left={p} />
          <span>{pct(1 - p)}</span>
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

/** Minimal multi-line chart in SVG with a hover crosshair and end labels. */
export function LineChart({
  series, height = 260, yMax = 1, format = (v: number) => pct(v),
}: {
  series: { name: string; color: string; points: { t: number; v: number }[] }[];
  height?: number; yMax?: number; format?: (v: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 720, H = height, padL = 40, padR = 150, padT = 12, padB = 26;
  const all = series.flatMap((s) => s.points);
  if (all.length < 2) return <p class="muted small">The chart fills in as results come in. One point is recorded every refresh while odds move.</p>;
  const t0 = Math.min(...all.map((p) => p.t)), t1 = Math.max(...all.map((p) => p.t));
  const x = (t: number) => padL + ((t - t0) / Math.max(1, t1 - t0)) * (W - padL - padR);
  const y = (v: number) => padT + (1 - v / yMax) * (H - padT - padB);
  const times = [...new Set(all.map((p) => p.t))].sort((a, b) => a - b);
  const ht = hover != null ? times[hover] : null;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * yMax);
  // End labels, nudged apart vertically.
  const ends = series
    .map((s) => ({ s, v: s.points.at(-1)!.v }))
    .sort((a, b) => b.v - a.v)
    .map((e) => ({ ...e, y: y(e.v) }));
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
  return (
    <div class="chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} class="chart"
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          let best = 0;
          times.forEach((t, i) => { if (Math.abs(x(t) - px) < Math.abs(x(times[best]) - px)) best = i; });
          setHover(best);
        }}
        onMouseLeave={() => setHover(null)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} class="grid" />
            <text x={padL - 6} y={y(v) + 4} class="axis" text-anchor="end">{format(v)}</text>
          </g>
        ))}
        <text x={padL} y={H - 6} class="axis">{new Date(t0).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</text>
        <text x={W - padR} y={H - 6} class="axis" text-anchor="end">{new Date(t1).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</text>
        {series.map((s) => (
          <path key={s.name} fill="none" stroke={s.color} stroke-width={2} stroke-linejoin="round"
            d={s.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('')} />
        ))}
        {ends.map((e) => (
          <text key={e.s.name} x={W - padR + 8} y={e.y + 4} class="end-label">
            <tspan fill={e.s.color}>●</tspan> {e.s.name.length > 16 ? e.s.name.slice(0, 15) + '…' : e.s.name} {format(e.v)}
          </text>
        ))}
        {ht != null && (
          <g>
            <line x1={x(ht)} x2={x(ht)} y1={padT} y2={H - padB} class="crosshair" />
            {series.map((s) => {
              const p = s.points.find((q) => q.t === ht);
              return p ? <circle key={s.name} cx={x(p.t)} cy={y(p.v)} r={4} fill={s.color} stroke="var(--card)" stroke-width={2} /> : null;
            })}
          </g>
        )}
      </svg>
      {ht != null && (
        <div class="tooltip">
          <div class="tt-head">{new Date(ht).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</div>
          {series
            .map((s) => ({ s, p: s.points.find((q) => q.t === ht) }))
            .filter((r) => r.p)
            .sort((a, b) => b.p!.v - a.p!.v)
            .map(({ s, p }) => (
              <div key={s.name} class="tt-row"><span style={{ color: s.color }}>●</span> {s.name} <b>{format(p!.v)}</b></div>
            ))}
        </div>
      )}
    </div>
  );
}

export function Empty({ children }: { children: ComponentChildren }) {
  return <p class="muted small">{children}</p>;
}

export const byId = (s: LeagueState) => new Map(s.teams.map((t) => [t.id, t]));
