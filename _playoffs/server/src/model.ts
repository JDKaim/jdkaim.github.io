// Turns raw ESPN payloads into the site's domain objects and per-team score distributions.
import type { GameState, PlayerLine, Pos, Team, TeamBox } from './types.js';

export const POS: Record<number, Pos> = { 1: 'QB', 2: 'RB', 3: 'WR', 4: 'TE', 5: 'K', 16: 'D/ST' };
export const SLOT: Record<number, string> = {
  0: 'QB', 2: 'RB', 4: 'WR', 6: 'TE', 16: 'D/ST', 17: 'K', 20: 'Bench', 21: 'IR', 23: 'FLEX',
};
const STARTING_SLOTS = new Set([0, 2, 4, 6, 16, 17, 23]);
const SLOT_ORDER = ['QB', 'RB', 'WR', 'TE', 'FLEX', 'D/ST', 'K'];

// ---------- NFL schedule & live games ----------

export interface ProGame { id: number; date: number; home: number; away: number }
export interface ProTeam { id: number; abbrev: string; bye: number; games: Record<number, ProGame[]> }
/** `scores`: points so far by pro team id. */
export interface LiveGame { state: GameState; detail: string; fracRemaining: number; scores: Map<number, number> }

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
    const scores = new Map<number, number>();
    for (const t of c?.competitors ?? []) if (t.score != null && t.score !== '') scores.set(Number(t.team?.id ?? t.id), Number(t.score));
    out.set(Number(ev.id), { state: s, detail: st?.type?.shortDetail ?? '', fracRemaining: frac, scores });
  }
  return out;
}

/** Implied team totals from the scoreboard's betting lines: total/2 minus or plus half the home spread. */
export function parseLines(raw: any): Map<number, number> {
  const out = new Map<number, number>();
  for (const ev of raw?.events ?? []) {
    const c = ev.competitions?.[0];
    const o = c?.odds?.[0];
    const total = Number(o?.overUnder), spread = Number(o?.spread);
    if (!c || !Number.isFinite(total) || !Number.isFinite(spread) || total <= 0) continue;
    for (const t of c.competitors ?? []) {
      const home = t.homeAway === 'home';
      out.set(Number(t.team?.id ?? t.id), home ? (total - spread) / 2 : (total + spread) / 2);
    }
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
  /** Sportsbook implied points per NFL team, by scoring period (empty until lines are posted). */
  lines?: Map<number, Map<number, number>>;
  /** The league's D/ST scoring (slot 16), for pricing the points-allowed and yards-allowed tiers. */
  dstScore?: (st: Record<number, number>) => number;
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
