// Live team-defense outlook. ESPN scores a D/ST's points-allowed and yards-allowed tiers "as things stand", so at
// kickoff a defense shows the full shutout bonus (often 10+) and loses it as the opponent scores. Treating those as
// banked points made win odds jump at kickoff and slide back, and showed up as big plays (Dec 13). Here only real
// defensive plays (sacks, takeaways, TDs, safeties, blocks, returns) are banked; the tier part is the expected value at
// the final whistle, given the score so far, the time left and how many points the opponent is expected to score.
import { PA_TIERS, YA_TIERS } from './plays.js';

type Stats = Record<number, number>;
export const TIER_IDS = [...PA_TIERS, ...YA_TIERS].map(([, id]) => id);

const tierOf = (tiers: [number, number][], v: number) => tiers.find(([hi]) => v <= hi)![1];

/** Distribution of the opponent's remaining points: Poisson scoring drives, each a TD (~7) or a field goal (3). */
function remainingPoints(mean: number): Float64Array {
  const MAX = 100;
  const out = new Float64Array(MAX + 1);
  if (mean <= 0.05) { out[0] = 1; return out; }
  const pTd = 0.58, perScore = pTd * 7 + (1 - pTd) * 3;
  const lambda = mean / perScore;
  let cur = new Float64Array(MAX + 1); cur[0] = 1; // points distribution after n scores
  let pn = Math.exp(-lambda);
  for (let n = 0; n <= 20; n++) {
    for (let r = 0; r <= MAX; r++) out[r] += pn * cur[r];
    const next = new Float64Array(MAX + 1);
    for (let r = 0; r <= MAX; r++) {
      if (!cur[r]) continue;
      if (r + 7 <= MAX) next[r + 7] += cur[r] * pTd; else next[MAX] += cur[r] * pTd;
      if (r + 3 <= MAX) next[r + 3] += cur[r] * (1 - pTd); else next[MAX] += cur[r] * (1 - pTd);
    }
    cur = next;
    pn *= lambda / (n + 1);
  }
  return out;
}

const phi = (x: number) => 0.5 * (1 + erf(x / Math.SQRT2));
function erf(x: number) {
  const s = Math.sign(x), a = Math.abs(x), t = 1 / (1 + 0.3275911 * a);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return s * y;
}

/**
 * Expected final tier points. allowedNow / yardsNow: so far; frac: share of the game left; oppPoints / oppYards: what
 * the opponent is expected to score and gain over a full game; value: the league's points for one tier stat.
 */
export function expectedTierPoints(allowedNow: number, yardsNow: number, frac: number, oppPoints: number, oppYards: number, value: (id: number) => number) {
  const f = Math.min(1, Math.max(0, frac));
  const dist = remainingPoints(f * oppPoints);
  let pa = 0;
  for (let r = 0; r < dist.length; r++) if (dist[r]) pa += dist[r] * value(tierOf(PA_TIERS, allowedNow + r));
  const mean = yardsNow + f * oppYards, sd = 85 * Math.sqrt(f);
  let ya = 0;
  if (sd < 1) ya = value(tierOf(YA_TIERS, Math.round(mean)));
  else {
    let lo = -Infinity;
    for (const [hi, id] of YA_TIERS) {
      const p = (Number.isFinite(hi) ? phi((hi + 0.5 - mean) / sd) : 1) - (Number.isFinite(lo) ? phi((lo + 0.5 - mean) / sd) : 0);
      ya += p * value(id);
      lo = hi;
    }
  }
  return pa + ya;
}

/** The tier points inside a stat line (ESPN's appliedStats, or stats priced with the league's scoring). */
export const tierPart = (applied: Stats | undefined) => TIER_IDS.reduce((t, id) => t + (applied?.[id] ?? 0), 0);
