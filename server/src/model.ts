// Turns raw ESPN payloads into the site's domain objects and per-team score distributions.
import type { GameState, PlayerLine, Pos, Team, TeamBox } from './types.js';

export const POS: Record<number, Pos> = { 1: 'QB', 2: 'RB', 3: 'WR', 4: 'TE', 5: 'K', 16: 'D/ST' };
export const SLOT: Record<number, string> = {
  0: 'QB', 2: 'RB', 4: 'WR', 6: 'TE', 16: 'D/ST', 17: 'K', 20: 'Bench', 21: 'IR', 23: 'FLEX',
};
const STARTING_SLOTS = new Set([0, 2, 4, 6, 16, 17, 23]);
const SLOT_ORDER = ['QB', 'RB', 'WR', 'TE', 'FLEX', 'D/ST', 'K'];

/**
 * Weekly scoring spread by position, calibrated on this league's 2026 weeks 1-13:
 * the standard deviation of (actual - ESPN projection) for started players, and the
 * mean projection it was measured at. A player's spread scales with sqrt(projection / mean).
 * Summed over a lineup this reproduces the observed team-level miss of ~26 points.
 */
const SPREAD: Record<Pos, { sd: number; mean: number }> = {
  QB: { sd: 12.0, mean: 20.2 },
  RB: { sd: 8.8, mean: 14.9 },
  WR: { sd: 9.1, mean: 12.7 },
  TE: { sd: 6.5, mean: 9.7 },
  K: { sd: 5.4, mean: 9.6 },
  'D/ST': { sd: 6.6, mean: 8.3 },
  OTHER: { sd: 6, mean: 8 },
};
/** Extra team-level uncertainty for weeks that haven't started (lineup changes, injuries, stale projections). */
export const FUTURE_WEEK_EXTRA_SD = 9;

export function playerSd(pos: Pos, projected: number): number {
  if (projected <= 0) return 0;
  const s = SPREAD[pos] ?? SPREAD.OTHER;
  return s.sd * Math.sqrt(Math.max(projected, 1) / s.mean);
}

// ---------- NFL schedule & live games ----------

export interface ProGame { id: number; date: number; home: number; away: number }
export interface ProTeam { id: number; abbrev: string; bye: number; games: Record<number, ProGame[]> }
export interface LiveGame { state: GameState; detail: string; fracRemaining: number }

export function parsePro(raw: any): Map<number, ProTeam> {
  const out = new Map<number, ProTeam>();
  for (const t of raw.settings?.proTeams ?? []) {
    const games: Record<number, ProGame[]> = {};
    for (const [sp, list] of Object.entries<any[]>(t.proGamesByScoringPeriod ?? {})) {
      games[Number(sp)] = list.map((g) => ({ id: g.id, date: g.date, home: g.homeProTeamId, away: g.awayProTeamId }));
    }
    out.set(t.id, { id: t.id, abbrev: t.abbrev, bye: t.byeWeek, games });
  }
  return out;
}

export function parseScoreboard(raw: any): Map<number, LiveGame> {
  const out = new Map<number, LiveGame>();
  for (const ev of raw?.events ?? []) {
    const c = ev.competitions?.[0];
    const st = c?.status ?? ev.status;
    const state = st?.type?.state;
    const period = st?.period ?? 0;
    const clock = st?.clock ?? 0;
    let frac = 1;
    let s: GameState = 'pre';
    if (state === 'in') {
      s = 'live';
      frac = period <= 4 ? Math.max(0, ((4 - period) * 900 + clock) / 3600) : 0.03;
    } else if (state === 'post') {
      s = 'final';
      frac = 0;
    }
    out.set(Number(ev.id), { state: s, detail: st?.type?.shortDetail ?? '', fracRemaining: frac });
  }
  return out;
}

// ---------- Teams ----------

export function parseTeams(league: any): Team[] {
  return league.teams.map((t: any) => {
    const r = t.record?.overall ?? {};
    return {
      id: t.id,
      name: String(t.name ?? `Team ${t.id}`).trim(),
      abbrev: t.abbrev ?? '',
      logo: t.logo ?? '',
      seed: t.playoffSeed ?? t.rankCalculatedFinal ?? 99,
      wins: r.wins ?? 0,
      losses: r.losses ?? 0,
      ties: r.ties ?? 0,
      pointsFor: r.pointsFor ?? 0,
      pointsAgainst: r.pointsAgainst ?? 0,
    } satisfies Team;
  });
}

// ---------- Players ----------

const statFor = (p: any, source: 0 | 1, sp: number) =>
  p.stats?.find((s: any) => s.statSourceId === source && s.scoringPeriodId === sp && s.statSplitTypeId === 1);

/** Average weekly projection for future weeks: ESPN's rest-of-season projection, else season average. */
function restOfSeasonAvg(p: any, season: number): number {
  const ros = p.stats?.find((s: any) => s.statSourceId === 1 && s.seasonId === season && s.statSplitTypeId === 2);
  if (ros?.appliedAverage != null) return ros.appliedAverage;
  const act = p.stats?.find((s: any) => s.statSourceId === 0 && s.seasonId === season && s.statSplitTypeId === 0);
  return act?.appliedAverage ?? 0;
}

export const headshot = (id: number, abbrev: string) =>
  id < 0
    ? `https://a.espncdn.com/i/teamlogos/nfl/500/${abbrev.toLowerCase()}.png`
    : `https://a.espncdn.com/i/headshots/nfl/players/full/${id}.png`;
export const nflLogo = (abbrev: string) =>
  abbrev && abbrev !== 'FA' ? `https://a.espncdn.com/i/teamlogos/nfl/500/${abbrev.toLowerCase()}.png` : '';

export interface Ctx {
  season: number;
  pro: Map<number, ProTeam>;
  live: Map<number, LiveGame>;
  now: number;
}

function gameFor(ctx: Ctx, proTeamId: number, sp: number) {
  const pt = ctx.pro.get(proTeamId);
  const g = pt?.games[sp]?.[0];
  if (!pt || !g) return { game: null, opponent: null as string | null };
  const home = g.home === proTeamId;
  const oppId = home ? g.away : g.home;
  const opp = ctx.pro.get(oppId)?.abbrev ?? '?';
  return { game: g, opponent: home ? `vs ${opp}` : `@${opp}` };
}

export function playerLine(entry: any, sp: number, ctx: Ctx): PlayerLine {
  const p = entry.playerPoolEntry?.player ?? {};
  const pos = POS[p.defaultPositionId] ?? 'OTHER';
  const proAbbrev = ctx.pro.get(p.proTeamId)?.abbrev ?? 'FA';
  const proj = statFor(p, 1, sp)?.appliedTotal ?? 0;
  const pts = statFor(p, 0, sp)?.appliedTotal ?? 0;
  const { game, opponent } = gameFor(ctx, p.proTeamId, sp);
  let state: GameState = 'none';
  let detail = '';
  let frac = 0;
  if (!game) {
    state = ctx.pro.get(p.proTeamId)?.bye === sp ? 'bye' : 'none';
    detail = state === 'bye' ? 'BYE' : '';
  } else {
    const lg = ctx.live.get(game.id);
    if (lg) {
      state = lg.state;
      detail = lg.detail;
      frac = lg.fracRemaining;
    } else if (game.date > ctx.now) {
      state = 'pre';
      frac = 1;
    } else {
      // No scoreboard info: assume ~3h20m games.
      const elapsed = (ctx.now - game.date) / (200 * 60 * 1000);
      state = elapsed >= 1 ? 'final' : 'live';
      frac = Math.max(0, 1 - elapsed);
    }
    if (state === 'pre') detail = new Date(game.date).toISOString();
  }
  const slotId = entry.lineupSlotId;
  return {
    id: p.id ?? entry.playerId,
    name: p.fullName ?? 'Unknown',
    pos,
    slot: SLOT[slotId] ?? 'Bench',
    starter: STARTING_SLOTS.has(slotId),
    proTeam: proAbbrev,
    opponent,
    headshot: headshot(p.id ?? entry.playerId, proAbbrev),
    teamLogo: nflLogo(proAbbrev),
    injuryStatus: p.injuryStatus && p.injuryStatus !== 'ACTIVE' && p.injuryStatus !== 'NORMAL' ? p.injuryStatus : null,
    projected: round(proj),
    points: round(pts),
    liveProjected: round(pts + frac * proj),
    game: { state, detail, kickoff: game?.date ?? null, fracRemaining: frac },
  };
}

const round = (x: number) => Math.round(x * 100) / 100;

/** Best possible lineup score from a set of player point values (QB, 2 RB, 2 WR, TE, FLEX, D/ST, K). */
export function optimalLineup<T extends { pos: Pos }>(players: T[], value: (p: T) => number) {
  const used = new Set<T>();
  const pick = (pos: Pos[], n: number) => {
    const picked = players
      .filter((p) => pos.includes(p.pos) && !used.has(p))
      .sort((a, b) => value(b) - value(a))
      .slice(0, n);
    picked.forEach((p) => used.add(p));
    return picked;
  };
  const lineup = [
    ...pick(['QB'], 1), ...pick(['RB'], 2), ...pick(['WR'], 2), ...pick(['TE'], 1),
    ...pick(['RB', 'WR', 'TE'], 1), ...pick(['D/ST'], 1), ...pick(['K'], 1),
  ];
  return { lineup, total: lineup.reduce((s, p) => s + value(p), 0) };
}

export function teamBox(teamId: number, entries: any[], sp: number, ctx: Ctx): TeamBox {
  const lines = entries.map((e) => playerLine(e, sp, ctx));
  const starters = lines
    .filter((l) => l.starter)
    .sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot));
  const bench = lines.filter((l) => !l.starter).sort((a, b) => b.points - a.points);
  const points = starters.reduce((s, l) => s + l.points, 0);
  const projected = starters.reduce((s, l) => s + l.liveProjected, 0);
  return {
    teamId,
    scoringPeriod: sp,
    points: round(points),
    projected: round(projected),
    starters,
    bench,
    benchPoints: round(bench.filter((b) => b.slot !== 'IR').reduce((s, l) => s + l.points, 0)),
    optimalPoints: round(optimalLineup(lines.filter((l) => l.slot !== 'IR'), (l) => l.points).total),
    playersLeft: starters.filter((l) => l.game.state === 'pre').length,
    playersLive: starters.filter((l) => l.game.state === 'live').length,
  };
}

// ---------- Score distributions ----------

export interface Dist { mu: number; sd: number }

/** Distribution of a team's final score for a scoring period that is underway (or about to start). */
export function boxDist(box: TeamBox): Dist {
  let mu = 0;
  let v = 0;
  for (const l of box.starters) {
    mu += l.points + l.game.fracRemaining * l.projected;
    const sd = playerSd(l.pos, l.projected);
    v += l.game.fracRemaining * sd * sd;
  }
  return { mu, sd: Math.sqrt(v) };
}

/** Distribution for a scoring period that hasn't started: best projected lineup from the full roster. */
export function futureDist(entries: any[], sp: number, ctx: Ctx): Dist {
  const players = entries
    .filter((e) => e.lineupSlotId !== 21)
    .map((e) => {
      const p = e.playerPoolEntry?.player ?? {};
      const pos = POS[p.defaultPositionId] ?? 'OTHER';
      const pt = ctx.pro.get(p.proTeamId);
      const onBye = !pt || pt.bye === sp || !pt.games[sp]?.length;
      const weekProj = statFor(p, 1, sp)?.appliedTotal;
      let proj = weekProj ?? restOfSeasonAvg(p, ctx.season);
      const inj = p.injuryStatus;
      if (inj === 'INJURY_RESERVE' || inj === 'SUSPENSION') proj = 0;
      else if (weekProj == null && inj === 'OUT') proj *= 0.4;
      else if (weekProj == null && inj === 'DOUBTFUL') proj *= 0.6;
      if (onBye) proj = 0;
      return { pos, proj };
    });
  const { lineup, total } = optimalLineup(players, (p) => p.proj);
  const v = lineup.reduce((s, p) => s + playerSd(p.pos, p.proj) ** 2, 0) + FUTURE_WEEK_EXTRA_SD ** 2;
  return { mu: total, sd: Math.sqrt(v) };
}

export const addDist = (a: Dist, b: Dist): Dist => ({ mu: a.mu + b.mu, sd: Math.hypot(a.sd, b.sd) });

/** P(a > b) for two independent normals. */
export function winProb(a: Dist, b: Dist): number {
  const s = Math.hypot(a.sd, b.sd);
  if (s < 1e-9) return a.mu > b.mu ? 1 : a.mu < b.mu ? 0 : 0.5;
  return normCdf((a.mu - b.mu) / s);
}

export function normCdf(z: number): number {
  // Abramowitz-Stegun 7.1.26 via erf
  const t = 1 / (1 + 0.3275911 * Math.abs(z / Math.SQRT2));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}
