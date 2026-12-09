// Prints fresh quantile tables for calib.ts from this league's completed weeks.
// Run: npm run build:server && node --env-file=.env dist/server/calibrate.js [lastWeek]
import { getBoxEntries, makeStore } from './league.js';
import { POS } from './model.js';

const cfg = { leagueId: process.env.LEAGUE_ID ?? '2119738', season: Number(process.env.SEASON ?? 2026), espnS2: process.env.ESPN_S2, swid: process.env.SWID };
const store = makeStore(process.env.DATA_DIR ?? 'data');
const last = Number(process.argv[2] ?? 13);
const z = new Map<string, number[]>();
for (let w = 1; w <= last; w++) {
  const seen = new Set<number>();
  for (const m of await getBoxEntries(cfg, store, w, w, true)) {
    for (const side of [m.home, m.away]) {
      for (const e of side?.rosterForCurrentScoringPeriod?.entries ?? []) {
        const p = e.playerPoolEntry?.player ?? {};
        const pos = POS[p.defaultPositionId];
        if (!pos || seen.has(p.id)) continue;
        seen.add(p.id);
        const st = (src: number) => p.stats?.find((s: any) => s.statSourceId === src && s.scoringPeriodId === w && s.statSplitTypeId === 1)?.appliedTotal;
        const proj = st(1), act = st(0);
        if (proj == null || act == null || proj < 1) continue;
        if (!z.has(pos)) z.set(pos, []);
        z.get(pos)!.push((act - proj) / Math.sqrt(proj));
      }
    }
  }
}
console.log('export const Z_QUANTILES: Record<string, number[]> = {');
for (const [pos, xs] of z) {
  xs.sort((a, b) => a - b);
  const q = Array.from({ length: 50 }, (_, k) => {
    const x = ((k + 0.5) / 50) * (xs.length - 1), lo = Math.floor(x), f = x - lo;
    return Math.round((xs[lo] * (1 - f) + xs[Math.min(lo + 1, xs.length - 1)] * f) * 1000) / 1000;
  });
  console.log(`  '${pos}': [${q.join(', ')}], // n=${xs.length}`);
}
console.log('};');
