// Past weeks: every matchup's box scores, the NFL finals and each rostered player's plays, for finished weeks.
// A finished week never changes, so each is built once (from ESPN) and then kept in the data cache and on the site.
import { getBoxEntries, getPro, type Store } from './league.js';
import { parseScoreboard, teamBox, type Ctx } from './model.js';
import { annotateBoxes } from './ours.js';
import { buildPlays, makeScorer } from './plays.js';
import { fetchGameSummary, fetchScoreboard, fetchSettings, type EspnConfig } from './espn.js';
import type { DefenseGame, GamePlay, LeagueState, Matchup, NflGame, TeamBox } from './types.js';

/** Bumped when the archive's shape changes, so cached weeks are built again. */
export const WEEK_V = 2;

export interface WeekArchive {
  v: number;
  season: number;
  week: number;
  /** Every matchup that week, final, with each side's box score for the week. */
  matchups: Matchup[];
  /** NFL games that week with final scores. */
  nflGames: NflGame[];
}
export interface WeekPlays { byPlayer: Record<number, GamePlay[]>; defense: Record<number, DefenseGame> }

const r1 = (x: number) => Math.round(x * 10) / 10;
const matchupPeriodOf = (sp: number, state: LeagueState) =>
  state.matchups.find((m) => m.scoringPeriods.includes(sp))?.matchupPeriod ?? (sp <= 15 ? sp : 16);

let scoring: any[] | null = null;

/** Builds one finished week from ESPN. */
export async function buildWeek(cfg: EspnConfig, store: Store, week: number, state: LeagueState): Promise<{ archive: WeekArchive; plays: WeekPlays } | null> {
  const pro = await getPro(cfg, store);
  const live = parseScoreboard(await fetchScoreboard(cfg, week).catch(() => null));
  const ctx: Ctx = { season: cfg.season, pro, live, now: Date.now() };
  const mp = matchupPeriodOf(week, state);
  const entries = await getBoxEntries(cfg, store, mp, week, true);

  const boxes = new Map<number, TeamBox>();
  const played = new Map<number, boolean>();
  for (const m of entries) for (const side of [m.home, m.away]) {
    const re = side?.rosterForCurrentScoringPeriod?.entries;
    if (!re?.length) continue;
    boxes.set(side.teamId, teamBox(side.teamId, re, week, ctx));
    for (const e of re) {
      const p = e.playerPoolEntry?.player;
      const st = (p?.stats ?? []).find((x: any) => x.statSourceId === 0 && x.statSplitTypeId === 1 && x.scoringPeriodId === week);
      if (p?.id != null) played.set(p.id, Number(st?.stats?.['210'] ?? 0) > 0);
    }
  }
  if (!boxes.size) return null;
  // ESPN reports today's injury status on old box scores, not that week's: leave it off.
  for (const b of boxes.values()) for (const l of [...b.starters, ...b.bench]) { l.injuryStatus = null; if (l.game.state !== 'bye' && l.game.state !== 'none') l.played = played.get(l.id) ?? true; }
  if (store.snap) annotateBoxes(boxes.values(), Infinity, undefined, store.snap);

  const matchups: Matchup[] = [];
  for (const m of entries) {
    const h = boxes.get(m.home?.teamId);
    if (!h) continue;
    const a = m.away ? boxes.get(m.away.teamId) : undefined;
    const id = `m${m.id}`;
    const known = state.matchups.find((x) => x.id === id);
    const tier = m.playoffTierType ?? 'NONE';
    const label = known?.label ?? (tier === 'NONE' ? `Week ${week}` : tier.startsWith('WINNERS') ? 'Playoffs' : 'Consolation');
    const hp = h.points, ap = a?.points ?? 0;
    const proj = (b: TeamBox | undefined) => r1((b?.starters ?? []).reduce((t, p) => t + p.projected, 0));
    matchups.push({
      id, matchupPeriod: mp, scoringPeriods: [week], bracket: known?.bracket ?? (tier === 'NONE' ? 'regular' : 'consolation'), label,
      homeId: h.teamId, awayId: a?.teamId ?? null, homePoints: hp, awayPoints: ap, homeProjected: proj(h), awayProjected: proj(a),
      homeWinProb: null, winnerId: a ? (hp > ap ? h.teamId : ap > hp ? a.teamId : null) : null, status: 'final', isEstimated: false,
      boxes: a ? { [h.teamId]: [h], [a.teamId]: [a] } : { [h.teamId]: [h] },
    });
  }

  const nflGames: NflGame[] = [];
  const seen = new Set<number>();
  for (const t of pro.values()) for (const g of t.games[week] ?? []) {
    if (seen.has(g.id)) continue;
    seen.add(g.id);
    const lg = live.get(g.id);
    nflGames.push({
      id: g.id, kickoff: g.date, home: pro.get(g.home)?.abbrev ?? '?', away: pro.get(g.away)?.abbrev ?? '?',
      state: lg?.state ?? 'final', detail: lg?.detail ?? 'Final', homeScore: lg?.scores.get(g.home) ?? null, awayScore: lg?.scores.get(g.away) ?? null,
    });
  }
  nflGames.sort((x, y) => x.kickoff - y.kickoff || x.id - y.id);

  // Plays for every rostered player that week (parsed games are cached by buildPlays).
  let plays: WeekPlays = { byPlayer: {}, defense: {} };
  try {
    scoring ??= (await fetchSettings(cfg))?.settings?.scoringSettings?.scoringItems ?? [];
    const abbrToId = new Map([...pro.values()].map((t) => [t.abbrev, t.id]));
    const roster = [];
    for (const b of boxes.values()) for (const l of [...b.starters, ...b.bench]) {
      const pid = abbrToId.get(l.proTeam);
      if (pid != null) roster.push({ id: l.id, name: l.name, pro: pid, dst: l.pos === 'D/ST' });
    }
    const games = nflGames.map((g) => ({ id: g.id, state: 'final', home: abbrToId.get(g.home) ?? -1, away: abbrToId.get(g.away) ?? -1 }));
    plays = await buildPlays(store.dataDir, cfg.season, week, games, roster, makeScorer(scoring!), fetchGameSummary, makeScorer(scoring!, 16));
  } catch (e) {
    console.warn(`week ${week} plays skipped:`, (e as Error).message);
  }
  return { archive: { v: WEEK_V, season: cfg.season, week, matchups, nflGames }, plays };
}

/** Each player's weeks in the archive, for the player pages: id -> name, position and one row per week. */
export interface PlayerWeeks { [id: string]: { n: string; p: string; w: [week: number, team: number, matchup: string, points: number, projected: number, starter: 0 | 1, played: 0 | 1 | -1][] } }

export function indexPlayers(archives: WeekArchive[]): PlayerWeeks {
  const out: PlayerWeeks = {};
  for (const a of [...archives].sort((x, y) => x.week - y.week)) for (const m of a.matchups) for (const [team, list] of Object.entries(m.boxes ?? {})) {
    for (const b of list) for (const p of [...b.starters, ...b.bench]) {
      const e = (out[p.id] ??= { n: p.name, p: p.pos, w: [] });
      e.n = p.name;
      e.w.push([a.week, Number(team), m.id, p.points, p.projected, p.starter ? 1 : 0, p.played == null ? -1 : p.played ? 1 : 0]);
    }
  }
  return out;
}
