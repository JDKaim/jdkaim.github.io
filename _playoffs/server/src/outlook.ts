// Player outlook: each rostered player's simulated points for every scoring period still to play.
import { isFillIn, playerDraws, type WeekPlan } from './engine.js';
import type { PlayerOutlook } from './types.js';

const r1 = (x: number) => Math.round(x * 10) / 10;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

export function buildOutlooks(weeks: WeekPlan[], csp: number): PlayerOutlook[] {
  const out: PlayerOutlook[] = [];
  // Only the week in progress for now; later weeks work the same way if they're wanted.
  for (const w of weeks.filter((x) => x.sp === csp)) {
    for (const p of w.players) {
      if (isFillIn(p.id) || p.team == null) continue;
      // A player ruled out (pAvail 0, often projected 0) still has a game; only a missing opponent means a bye.
      const hasGame = p.opp != null || p.base !== 0 || p.rest > 0;
      const d = playerDraws(p).sort();
      const n = d.length;
      const at = (q: number) => r1(d[Math.min(n - 1, Math.floor(q * n))]);
      let sum = 0;
      for (const v of d) sum += v;
      // One-point bins, lowest to highest; the top 0.5% is folded into the last bin so a rare monster game
      // doesn't stretch the chart.
      const lo = Math.floor(d[0]), hi = Math.max(lo + 1, Math.ceil(d[Math.floor(0.995 * (n - 1))]));
      const raw = new Array(hi - lo).fill(0);
      for (const v of d) raw[Math.min(hi - lo - 1, Math.max(0, Math.floor(v) - lo))]++;
      // Chance of at least lo + k points, straight from the draws (exact for the thresholds on the page).
      const over: number[] = [];
      let j = 0;
      for (let x = lo; x <= Math.ceil(d[n - 1]); x++) { while (j < n && d[j] < x) j++; over.push(r3((n - j) / n)); }
      // The chart is lightly smoothed (Gaussian, 1.5 points): the quantile table is piecewise linear, which
      // otherwise shows up as spiky bars that aren't real.
      const hist = raw.map((_, k) => {
        let s = 0, wsum = 0;
        for (let m = Math.max(0, k - 4); m <= Math.min(raw.length - 1, k + 4); m++) {
          const wt = Math.exp(-((m - k) ** 2) / (2 * 1.5 * 1.5));
          s += wt * raw[m]; wsum += wt;
        }
        return s / wsum;
      });
      const hs = hist.reduce((a, b) => a + b, 0) || 1;
      const live = w.sp === csp && p.pAvail === 1 && (p.frac ?? 1) < 1;
      out.push({
        id: p.id, name: p.name ?? '', pos: p.pos, nfl: p.nfl ?? '', opp: p.opp ?? null, teamId: p.team, sp: w.sp,
        starter: !!p.starter, status: p.status ?? null,
        state: !hasGame ? 'bye' : live ? ((p.frac ?? 0) <= 0 ? 'final' : 'live') : 'pre',
        pPlay: r3(p.pAvail), sofar: r1(p.base), proj: r1(p.proj ?? p.base + p.rest), espn: p.espn != null ? r1(p.espn) : null,
        adj: p.adj ? { line: r3(p.adj.line), form: r3(p.adj.form), usage: r3(p.adj.usage), script: r3(p.adj.script ?? 1) } : null, left: r3(p.frac ?? 1),
        mean: r1(sum / n), pct: [at(0.1), at(0.25), at(0.5), at(0.75), at(0.9)],
        hist: { lo, p: hist.map((c) => r3(c / hs)) }, over,
      });
    }
  }
  return out;
}
