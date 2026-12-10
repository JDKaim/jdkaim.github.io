// Weekly recap: built from ESPN box scores for a finished week, plus our own odds history when we have it.
import { getBoxEntries, getPro } from './league.js';
import { phi } from './engine.js';
import { teamBox, type Ctx } from './model.js';
import { annotateBoxes } from './ours.js';
import type { EspnConfig } from './espn.js';
import type { Store } from './league.js';
import type { HistoryPoint, LeagueState, PlayerLine, Recap, RecapGame, TeamBox } from './types.js';

const cache = new Map<number, Recap>();
const r1 = (x: number) => Math.round(x * 10) / 10;

/** Matchup period of a scoring period: from the posted playoff matchups (the final spans two weeks), else 1:1. */
const matchupPeriodOf = (sp: number, state: LeagueState) =>
  state.matchups.find((m) => m.scoringPeriods.includes(sp))?.matchupPeriod ?? (sp <= 15 ? sp : 16);
const GAME_MS = 4 * 3600_000;

export async function buildRecap(cfg: EspnConfig, store: Store, week: number, state: LeagueState, history: HistoryPoint[]): Promise<Recap | null> {
  const complete = week <= (state.lastRecapWeek ?? state.currentScoringPeriod - 1);
  if (!complete) return null;
  const hit = cache.get(week);
  if (hit) return hit;

  const pro = await getPro(cfg, store);
  const ctx: Ctx = { season: cfg.season, pro, live: new Map(), now: Date.now() };
  const mp = matchupPeriodOf(week, state);
  const boxesFor = async (sp: number) => {
    const out = new Map<number, TeamBox>();
    for (const m of await getBoxEntries(cfg, store, mp, sp, true)) for (const side of [m.home, m.away]) {
      const re = side?.rosterForCurrentScoringPeriod?.entries;
      if (re?.length) out.set(side.teamId, teamBox(side.teamId, re, sp, ctx));
    }
    // Our projections as of kickoff (playoff weeks), beside ESPN's.
    if (store.snap) annotateBoxes(out.values(), Infinity, undefined, store.snap);
    return out;
  };
  const entries = await getBoxEntries(cfg, store, mp, week, true);
  const boxes = await boxesFor(week);
  // A two-week matchup (the final): its earlier weeks count toward the result, and after its first week it isn't decided yet.
  const sps = state.matchups.find((m) => m.matchupPeriod === mp)?.scoringPeriods ?? [week];
  const earlier = new Map<number, number>(); // teamId -> points from this matchup's earlier weeks
  for (const sp of sps.filter((x) => x < week)) for (const [id, b] of await boxesFor(sp)) earlier.set(id, (earlier.get(id) ?? 0) + b.points);
  const partial = week < sps[sps.length - 1] ? `after week ${sps.indexOf(week) + 1} of ${sps.length}` : undefined;
  // This week's NFL games, for picking our odds history: kickoff of the first to the end of the last.
  const kicks = [...pro.values()].flatMap((t) => (t.games[week] ?? []).map((g) => g.date)).filter((d) => d > 0);
  const weekStart = kicks.length ? Math.min(...kicks) : 0, weekEnd = kicks.length ? Math.max(...kicks) + GAME_MS : 0;
  const pregameProj = (b: TeamBox) => b.starters.reduce((s, p) => s + p.projected, 0);
  const firstOdds = (id: string) => history.find((h) => h.games?.[id] != null)?.games[id];

  const games: RecapGame[] = [];
  for (const m of entries) {
    if (!m.away) continue;
    const h = boxes.get(m.home.teamId), a = boxes.get(m.away.teamId);
    if (!h || !a) continue;
    const id = `m${m.id}`;
    const known = state.matchups.find((x) => x.id === id);
    const tier = m.playoffTierType ?? 'NONE';
    const label = known?.label ?? (tier === 'NONE' ? `Week ${week}` : tier.startsWith('WINNERS') ? 'Playoffs' : 'Consolation');
    const hp = pregameProj(h), ap = pregameProj(a);
    const sim = week >= 14 ? firstOdds(id) : undefined;
    games.push({
      id, label, partial, homeId: h.teamId, awayId: a.teamId,
      homePoints: r1(h.points + (earlier.get(h.teamId) ?? 0)), awayPoints: r1(a.points + (earlier.get(a.teamId) ?? 0)),
      homePre: sim ?? phi((hp - ap) / (26 * Math.SQRT2)), preSource: sim != null ? 'sim' : 'projections',
      homeProj: r1(hp), awayProj: r1(ap), homeOptimal: h.optimalPoints, awayOptimal: a.optimalPoints,
    });
  }
  if (!games.length) return null;

  // Upset: the winner with the lowest pre-game chance.
  let upset: Recap['upset'] = null;
  const decided = games.filter((g) => !g.partial);
  for (const g of decided) {
    if (g.homePoints === g.awayPoints) continue;
    const homeWon = g.homePoints > g.awayPoints;
    const pre = homeWon ? g.homePre : 1 - g.homePre;
    if (pre < 0.5 && (!upset || pre < upset.pre)) upset = { gameId: g.id, winnerId: homeWon ? g.homeId : g.awayId, loserId: homeWon ? g.awayId : g.homeId, pre };
  }
  const margin = (g: RecapGame) => Math.abs(g.homePoints - g.awayPoints);
  const byMargin = [...decided].sort((x, y) => margin(x) - margin(y));
  const teamsPlayed = [...boxes.values()];
  const byPts = [...teamsPlayed].sort((x, y) => y.points - x.points);

  const starters = teamsPlayed.flatMap((b) => b.starters.map((player) => ({ teamId: b.teamId, player })));
  const mvps = [...starters].sort((x, y) => y.player.points - x.player.points).slice(0, 3);
  const duds = starters
    .filter((s) => s.player.projected >= 8)
    .map((s) => ({ ...s, diff: r1(s.player.points - s.player.projected) }))
    .sort((x, y) => x.diff - y.diff)
    .slice(0, 3);

  // Bench blunders: points left on the bench, the best benched player and the starter he could have replaced.
  const blunders = teamsPlayed.map((b) => {
    const g = games.find((x) => x.homeId === b.teamId || x.awayId === b.teamId);
    const opp = g ? (g.homeId === b.teamId ? g.awayPoints : g.homePoints) : 0;
    const left = r1(b.optimalPoints - b.points);
    let benchStar: PlayerLine | null = null, benchedFor: PlayerLine | null = null, best = 0;
    for (const bp of b.bench) {
      if (bp.slot === 'IR') continue;
      for (const st of b.starters) {
        const fits = st.slot === bp.pos || (st.slot === 'FLEX' && ['RB', 'WR', 'TE'].includes(bp.pos));
        const gain = bp.points - st.points;
        if (fits && gain > best) { best = gain; benchStar = bp; benchedFor = st; }
      }
    }
    // Costly: this week's best lineup alone would have flipped a decided game.
    const mine = g ? (g.homeId === b.teamId ? g.homePoints : g.awayPoints) : 0;
    return { teamId: b.teamId, left, costly: !!g && !g.partial && mine < opp && mine + b.optimalPoints - b.points > opp, benchStar, benchedFor };
  }).filter((x) => x.left >= 1).sort((x, y) => Number(y.costly) - Number(x.costly) || y.left - x.left).slice(0, 4);

  // Odds movers and the biggest swing, from our history during this week's NFL games (playoff era only).
  const ids = new Set(games.map((g) => g.id));
  const inWeek = history.filter((h) => h.t >= weekStart && h.t <= weekEnd);
  const movers: Recap['movers'] = [];
  const first = history.findLast((h) => h.t < weekStart) ?? inWeek[0], last = inWeek.at(-1);
  if (first && last && first !== last && Object.keys(first.games ?? {}).concat(Object.keys(last.games ?? {})).some((k) => ids.has(k))) {
    for (const kind of ['title', 'toilet'] as const) {
      // Teams at 0% aren't stored, so an eliminated team shows up only in the earlier point.
      for (const id of new Set([...Object.keys(first[kind]), ...Object.keys(last[kind])].map(Number))) {
        const from = first[kind][id] ?? 0, to = last[kind][id] ?? 0;
        if (Math.abs(to - from) >= 0.02) movers.push({ teamId: id, kind, from, to });
      }
    }
    movers.sort((x, y) => Math.abs(y.to - y.from) - Math.abs(x.to - x.from));
  }
  const swings = inWeek.flatMap((h) => h.events ?? []).filter((e) => ids.has(e.matchupId));
  const swing = swings.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))[0] ?? null;

  const recap: Recap = {
    week, complete, games,
    upset,
    closest: byMargin[0]?.id ?? null,
    blowout: byMargin[byMargin.length - 1]?.id ?? null,
    high: { teamId: byPts[0].teamId, points: byPts[0].points },
    low: { teamId: byPts[byPts.length - 1].teamId, points: byPts[byPts.length - 1].points },
    mvps, duds, blunders, movers: movers.slice(0, 6), swing,
  };
  cache.set(week, recap);
  return recap;
}
