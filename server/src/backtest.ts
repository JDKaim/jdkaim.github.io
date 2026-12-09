// Backtest: replays Weeks 1-13 with only pregame information (ESPN's weekly projections, each manager's
// actual lineup, player volatility and correlations measured from earlier weeks) and checks how well the
// win probabilities matched what happened.  Run: npm run build:server && node --env-file=.env dist/server/backtest.js
import { writeFileSync } from 'node:fs';
import { fetchLeague, fetchPlayerPool } from './espn.js';
import { compileWeek, makeRng, sampleWeek, phi } from './engine.js';
import { getBoxEntries, getPro, makeStore } from './league.js';
import { buildWeekPlan } from './plan.js';
import { computeSeason } from './season.js';

const cfg = { leagueId: process.env.LEAGUE_ID ?? '2119738', season: Number(process.env.SEASON ?? 2026), espnS2: process.env.ESPN_S2, swid: process.env.SWID };
const store = makeStore(process.env.DATA_DIR ?? 'data');
const RUNS = 20000;
const LAST = 13;

const league = await fetchLeague(cfg);
const pro = await getPro(cfg, store);
const pool = await fetchPlayerPool(cfg, LAST + 1);

type Row = { week: number; p: number; pIndep: p; pNormal: number; won: number };
type p = number;
const rows: Row[] = [];
for (let w = 1; w <= LAST; w++) {
  const season = computeSeason(pool, pro, w - 1, cfg.season);
  const entries = await getBoxEntries(cfg, store, w, w, true);
  const byTeam = new Map<number, any[]>();
  for (const m of entries) for (const side of [m.home, m.away]) if (side) byTeam.set(side.teamId, side.rosterForCurrentScoringPeriod?.entries ?? []);
  const ctx = { season: cfg.season, pro, live: new Map(), now: 0 };
  const plan = buildWeekPlan({ sp: w, csp: w, entriesByTeam: byTeam, ctx, season, fixedLineups: true });
  const indep = { ...plan, groups: [] };
  const run = (pl: typeof plan) => {
    const cw = compileWeek(pl);
    const rng = makeRng(1234 + w);
    const wins = new Map<string, number>();
    const out = new Map<number, number>();
    for (let r = 0; r < RUNS; r++) {
      sampleWeek(cw, rng, out);
      for (const m of entries) {
        if (!m.away) continue;
        const k = String(m.id);
        if (out.get(m.home.teamId)! > out.get(m.away.teamId)!) wins.set(k, (wins.get(k) ?? 0) + 1);
      }
    }
    return wins;
  };
  const wCorr = run(plan), wInd = run(indep);
  for (const m of entries) {
    if (!m.away) continue;
    const projH = m.home.rosterForCurrentScoringPeriod.entries.filter((e: any) => ![20, 21].includes(e.lineupSlotId))
      .reduce((s: number, e: any) => s + (e.playerPoolEntry.player.stats.find((x: any) => x.statSourceId === 1 && x.scoringPeriodId === w)?.appliedTotal ?? 0), 0);
    const projA = m.away.rosterForCurrentScoringPeriod.entries.filter((e: any) => ![20, 21].includes(e.lineupSlotId))
      .reduce((s: number, e: any) => s + (e.playerPoolEntry.player.stats.find((x: any) => x.statSourceId === 1 && x.scoringPeriodId === w)?.appliedTotal ?? 0), 0);
    rows.push({
      week: w,
      p: (wCorr.get(String(m.id)) ?? 0) / RUNS,
      pIndep: (wInd.get(String(m.id)) ?? 0) / RUNS,
      pNormal: phi((projH - projA) / (26 * Math.SQRT2)),
      won: m.home.totalPoints > m.away.totalPoints ? 1 : 0,
    });
  }
}

const brier = (k: keyof Row) => rows.reduce((s, r) => s + ((r[k] as number) - r.won) ** 2, 0) / rows.length;
const logloss = (k: keyof Row) => -rows.reduce((s, r) => { const p = Math.min(0.99, Math.max(0.01, r[k] as number)); return s + (r.won ? Math.log(p) : Math.log(1 - p)); }, 0) / rows.length;
const acc = (k: keyof Row) => rows.filter((r) => ((r[k] as number) > 0.5 ? 1 : 0) === r.won).length / rows.length;
const bins = [0, 0.2, 0.35, 0.5, 0.65, 0.8, 1.001].slice(0, -1).map((lo, i, arr) => {
  const hi = [0.2, 0.35, 0.5, 0.65, 0.8, 1.001][i];
  // Fold to favorite's perspective.
  const fav = rows.map((r) => (r.p >= 0.5 ? { p: r.p, won: r.won } : { p: 1 - r.p, won: 1 - r.won }));
  const b = fav.filter((r) => r.p >= lo && r.p < hi);
  return { range: `${Math.round(lo * 100)}-${Math.round(Math.min(hi, 1) * 100)}%`, n: b.length, predicted: b.length ? b.reduce((s, r) => s + r.p, 0) / b.length : null, actual: b.length ? b.reduce((s, r) => s + r.won, 0) / b.length : null };
}).filter((b) => b.n);

const summary = {
  games: rows.length,
  model: { brier: brier('p'), logloss: logloss('p'), accuracy: acc('p') },
  noCorrelation: { brier: brier('pIndep'), logloss: logloss('pIndep'), accuracy: acc('pIndep') },
  simpleNormal: { brier: brier('pNormal'), logloss: logloss('pNormal'), accuracy: acc('pNormal') },
  coinFlip: { brier: 0.25, logloss: Math.log(2) },
  calibration: bins,
};
console.log(JSON.stringify(summary, null, 2));
writeFileSync(`${store.dataDir}/backtest.json`, JSON.stringify(summary));
