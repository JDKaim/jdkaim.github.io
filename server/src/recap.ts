// Weekly recap: built from ESPN box scores for a finished week, plus our own odds history when we have it.
import { getBoxEntries, getPro } from './league.js';
import { phi } from './engine.js';
import { teamBox, type Ctx } from './model.js';
import type { EspnConfig } from './espn.js';
import type { Store } from './league.js';
import type { HistoryPoint, LeagueState, PlayerLine, Recap, RecapGame, TeamBox } from './types.js';

const cache = new Map<number, Recap>();
const r1 = (x: number) => Math.round(x * 10) / 10;

export const matchupPeriodOf = (sp: number) => (sp <= 15 ? sp : 16);

export async function buildRecap(cfg: EspnConfig, store: Store, week: number, state: LeagueState, history: HistoryPoint[]): Promise<Recap | null> {
  const complete = week < state.currentScoringPeriod;
  if (!complete) return null;
  const hit = cache.get(week);
  if (hit) return hit;

  const pro = await getPro(cfg, store);
  const ctx: Ctx = { season: cfg.season, pro, live: new Map(), now: Date.now() };
  const entries = await getBoxEntries(cfg, store, matchupPeriodOf(week), week, true);
  const boxes = new Map<number, TeamBox>();
  for (const m of entries) for (const side of [m.home, m.away]) {
    const re = side?.rosterForCurrentScoringPeriod?.entries;
    if (re?.length) boxes.set(side.teamId, teamBox(side.teamId, re, week, ctx));
  }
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
      id, label, homeId: h.teamId, awayId: a.teamId, homePoints: h.points, awayPoints: a.points,
      homePre: sim ?? phi((hp - ap) / (26 * Math.SQRT2)), preSource: sim != null ? 'sim' : 'projections',
      homeProj: r1(hp), awayProj: r1(ap), homeOptimal: h.optimalPoints, awayOptimal: a.optimalPoints,
    });
  }
  if (!games.length) return null;

  // Upset: the winner with the lowest pre-game chance.
  let upset: Recap['upset'] = null;
  for (const g of games) {
    if (g.homePoints === g.awayPoints) continue;
    const homeWon = g.homePoints > g.awayPoints;
    const pre = homeWon ? g.homePre : 1 - g.homePre;
    if (pre < 0.5 && (!upset || pre < upset.pre)) upset = { gameId: g.id, winnerId: homeWon ? g.homeId : g.awayId, loserId: homeWon ? g.awayId : g.homeId, pre };
  }
  const margin = (g: RecapGame) => Math.abs(g.homePoints - g.awayPoints);
  const byMargin = [...games].sort((x, y) => margin(x) - margin(y));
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
    return { teamId: b.teamId, left, costly: !!g && b.points < opp && b.optimalPoints > opp, benchStar, benchedFor };
  }).filter((x) => x.left >= 1).sort((x, y) => Number(y.costly) - Number(x.costly) || y.left - x.left).slice(0, 4);

  // Odds movers and the biggest swing, from our history during this week (playoff era only).
  const ids = new Set(games.map((g) => g.id));
  const during = history.filter((h) => Object.keys(h.games ?? {}).some((k) => ids.has(k)));
  const movers: Recap['movers'] = [];
  if (during.length >= 2) {
    const first = during[0], last = history[history.indexOf(during[during.length - 1]) + 1] ?? during[during.length - 1];
    for (const kind of ['title', 'toilet'] as const) {
      for (const [id, to] of Object.entries(last[kind])) {
        const from = first[kind][Number(id)] ?? 0;
        if (Math.abs(to - from) >= 0.02) movers.push({ teamId: Number(id), kind, from, to });
      }
    }
    movers.sort((x, y) => Math.abs(y.to - y.from) - Math.abs(x.to - x.from));
  }
  const swings = history.flatMap((h) => h.events ?? []).filter((e) => ids.has(e.matchupId));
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
