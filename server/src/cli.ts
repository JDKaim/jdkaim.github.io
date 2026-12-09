// Prints a one-off snapshot to the console: `npm run build:server && npm run sim:check`
import { buildState, makeStore } from './league.js';
import { stopSimulationWorker } from './worker.js';

const cfg = { leagueId: process.env.LEAGUE_ID ?? '2119738', season: Number(process.env.SEASON ?? 2026), espnS2: process.env.ESPN_S2, swid: process.env.SWID };
const s = await buildState(cfg, makeStore(process.env.DATA_DIR ?? 'data'));
const name = (id: number | null) => s.teams.find((t) => t.id === id)?.name ?? '-';
const pct = (x: number | null) => (x == null ? '  -  ' : `${(x * 100).toFixed(1).padStart(5)}%`);
console.log(`${s.leagueName} · matchup period ${s.currentMatchupPeriod} · sim ${s.sim.runs} runs in ${s.sim.ms}ms`);
console.log('\nTeam                         Title  Final  WinNext InFinal Toilet  TBLoss');
for (const o of [...s.sim.teams].sort((a, b) => b.title - a.title || b.toiletLoser - a.toiletLoser)) {
  console.log(`${name(o.teamId).padEnd(28)} ${pct(o.title)} ${pct(o.makeFinal)} ${pct(o.winNext)} ${pct(o.inFinal)} ${pct(o.toiletBowl)} ${pct(o.toiletLoser)}`);
}
console.log('\nMatchups');
for (const m of s.matchups) console.log(`wk${m.matchupPeriod} ${m.label.padEnd(20)} ${name(m.homeId)} ${m.homeProjected} v ${m.awayProjected} ${name(m.awayId)}  home ${pct(m.homeWinProb)} ${m.status}${m.isEstimated ? ' (est)' : ''}`);
console.log('\nTop pairings');
for (const p of s.sim.pairings.slice(0, 30)) console.log(`${p.roundLabel.padEnd(20)} ${name(p.aId)} v ${name(p.bId)}  chance ${pct(p.chance)}  ${pct(p.aWin)}  lev ${p.leverage}`);
console.log(s.notes);
stopSimulationWorker();
