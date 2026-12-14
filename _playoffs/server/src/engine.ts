// Player-level scoring engine. Plans are plain data (built from ESPN data on the main thread);
// sampling is pure and runs inside the simulation worker.
import { Z_QUANTILES } from './calib.js';

export type Slot = 'QB' | 'RB' | 'WR' | 'TE' | 'FLEX' | 'D/ST' | 'K';
export const LINEUP: Slot[] = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'D/ST', 'K'];
const FLEX_OK = new Set(['RB', 'WR', 'TE']);
export const fits = (pos: string, slot: Slot) => (slot === 'FLEX' ? FLEX_OK.has(pos) : pos === slot);
/** Replacement-level free-agent fill-ins get small negative ids (ESPN's D/STs use -16001 and below). */
export const fillInId = (teamId: number, k: number) => -(teamId * 100 + k + 1);
export const isFillIn = (id: number) => id < 0 && id > -10000;

export interface SimPlayer {
  id: number;
  pos: string;
  /** Display info (used for the rooting guide). */
  name?: string;
  team?: number;
  nfl?: string;
  /** Points already scored (live/final games). */
  base: number;
  /** Expected points still to come = remaining share x projection. */
  rest: number;
  /** Scale of the random part = sqrt(projection) x player volatility x sqrt(remaining share). */
  scale: number;
  /** Chance he plays (1 once his game has started). */
  pAvail: number;
  /** Display only (player outlook page): full-game projection, share of his NFL game left, injury status,
   *  whether he's in his fantasy lineup, and his NFL opponent. */
  proj?: number;
  frac?: number;
  /** ESPN's own projection, and the factors behind ours (betting line, recent form, live usage). */
  espn?: number;
  adj?: { line: number; form: number; usage: number; script?: number };
  status?: string;
  starter?: boolean;
  /** His ESPN lineup slot when he's a starter (the start/sit helper). */
  slot?: Slot;
  opp?: string;
}

export interface TeamWeekPlan {
  /** Players locked into the lineup (their game has started, or the lineup is fixed for a backtest). */
  locked: number[];
  /** Open lineup slots still to fill. */
  open: Slot[];
  /** Candidates for open slots, sorted by projection (best first). Managers pick by projection. */
  candidates: number[];
}

export interface WeekPlan {
  sp: number;
  players: SimPlayer[];
  teams: Record<number, TeamWeekPlan>;
  /** Correlated groups (one per NFL game): player indices and the lower Cholesky factor (row-major n x n). */
  groups: { idx: number[]; chol: number[] }[];
}

// ---------- Random numbers (seeded, so odds only move when information changes) ----------

export function makeRng(seed: number) {
  let a = seed >>> 0, b = 0x9e3779b9, c = 0x243f6a88, d = 0xb7e15162;
  const next = () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    const t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    const r = (t + d) | 0;
    c = (c + r) | 0;
    return (r >>> 0) / 4294967296;
  };
  for (let i = 0; i < 20; i++) next();
  let spare: number | null = null;
  const normal = () => {
    if (spare != null) { const s = spare; spare = null; return s; }
    let u = 0;
    while (u === 0) u = next();
    const v = next();
    const r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
  return { uniform: next, normal };
}
export type Rng = ReturnType<typeof makeRng>;

// ---------- Correlation ----------

/** Lower Cholesky factor; if the matrix isn't positive definite, shrink correlations until it is. */
export function cholesky(corr: number[][]): number[] {
  const n = corr.length;
  for (let shrink = 1; shrink > 0; shrink -= 0.1) {
    const L = new Array(n * n).fill(0);
    let ok = true;
    for (let i = 0; i < n && ok; i++) {
      for (let j = 0; j <= i; j++) {
        let s = i === j ? 1 : corr[i][j] * shrink;
        for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
        if (i === j) {
          if (s <= 1e-9) { ok = false; break; }
          L[i * n + i] = Math.sqrt(s);
        } else {
          L[i * n + j] = s / L[j * n + j];
        }
      }
    }
    if (ok) return L;
  }
  const I = new Array(n * n).fill(0);
  for (let i = 0; i < n; i++) I[i * n + i] = 1;
  return I;
}

/** Standard normal CDF. */
export function phi(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp(-(z * z) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

// ---------- Sampling ----------

/** A WeekPlan prepared for fast repeated sampling (typed arrays, no per-run allocation). */
export interface CompiledWeek {
  sp: number;
  n: number;
  base: Float64Array; rest: Float64Array; scale: Float64Array; pAvail: Float64Array;
  table: Float64Array[]; // quantile table per player
  floor: Float64Array;
  /** Correlated group of each player (-1 = none) and his row in that group's Cholesky factor. */
  groupOf: Int32Array; rowOf: Int32Array;
  groups: { size: number; chol: Float64Array; e: Float64Array; stamp: number }[];
  teams: { id: number; locked: Int32Array; open: Int32Array[] }[];
  avail: Uint8Array; used: Int32Array; stamp: number;
  /** Each player's index in the run-wide availability draws (shared across weeks). */
  gidx: Int32Array;
}

export function compileWeek(plan: WeekPlan): CompiledWeek {
  const n = plan.players.length;
  const f64 = (fn: (p: SimPlayer) => number) => Float64Array.from(plan.players, fn);
  const groupOf = new Int32Array(n).fill(-1), rowOf = new Int32Array(n);
  plan.groups.forEach((g, gi) => g.idx.forEach((i, r) => { groupOf[i] = gi; rowOf[i] = r; }));
  return {
    sp: plan.sp,
    n,
    base: f64((p) => p.base), rest: f64((p) => p.rest), scale: f64((p) => p.scale), pAvail: f64((p) => p.pAvail),
    table: plan.players.map((p) => Float64Array.from(Z_QUANTILES[p.pos] ?? Z_QUANTILES.WR)),
    floor: f64((p) => (p.rest > 0 ? p.base + (p.pos === 'D/ST' ? -20 : -2) : -Infinity)),
    groupOf, rowOf,
    groups: plan.groups.map((g) => ({ size: g.idx.length, chol: Float64Array.from(g.chol), e: new Float64Array(g.idx.length), stamp: 0 })),
    teams: Object.entries(plan.teams).map(([id, t]) => ({
      id: Number(id),
      locked: Int32Array.from(t.locked),
      // Fixed slots first, FLEX last; each with its eligible candidates in the manager's order of preference.
      open: [...t.open].sort((a, b) => (a === 'FLEX' ? 1 : 0) - (b === 'FLEX' ? 1 : 0))
        .map((slot) => Int32Array.from(t.candidates.filter((i) => fits(plan.players[i].pos, slot)))),
    })),
    avail: new Uint8Array(n), used: new Int32Array(n), stamp: 0, gidx: new Int32Array(n).fill(-1),
  };
}

function quantile(q: Float64Array, u: number): number {
  const n = q.length;
  const x = u * n - 0.5;
  if (x <= 0) return q[0] + x * (q[1] - q[0]);
  if (x >= n - 1) return q[n - 1] + (x - (n - 1)) * (q[n - 1] - q[n - 2]);
  const i = x | 0;
  return q[i] + (x - i) * (q[i + 1] - q[i]);
}

let runStamp = 0;

/** One player's score this run. Correlated draws are generated per NFL game, only when someone in it is needed. */
function playerPoints(w: CompiledWeek, i: number, rng: Rng): number {
  if (w.scale[i] <= 0) return w.base[i] + w.rest[i];
  let z: number;
  const gi = w.groupOf[i];
  if (gi < 0) z = rng.normal();
  else {
    const g = w.groups[gi];
    if (g.stamp !== runStamp) {
      for (let k = 0; k < g.size; k++) g.e[k] = rng.normal();
      g.stamp = runStamp;
    }
    const r = w.rowOf[i], row = r * g.size;
    z = 0;
    for (let k = 0; k <= r; k++) z += g.chol[row + k] * g.e[k];
  }
  const v = w.base[i] + w.rest[i] + w.scale[i] * quantile(w.table[i], phi(z));
  return v > w.floor[i] ? v : w.floor[i];
}

/**
 * Samples one week: who is available, each manager's lineup (their starters this week, best available
 * by projection later), and the chosen players' scores (correlated within NFL games, skewed per position).
 * Writes team totals into out.
 */
export function sampleWeek(w: CompiledWeek, rng: Rng, out: Map<number, number>, chosen?: Float64Array, availU?: Float64Array) {
  runStamp++;
  const { n, avail } = w;
  if (chosen) chosen.fill(NaN);
  // With availU, one uniform per player per run is reused in every week, so injuries carry forward.
  if (availU) for (let i = 0; i < n; i++) { const g = w.gidx[i]; avail[i] = (g >= 0 ? availU[g] : rng.uniform()) < w.pAvail[i] ? 1 : 0; }
  else for (let i = 0; i < n; i++) avail[i] = rng.uniform() < w.pAvail[i] ? 1 : 0;
  const used = w.used;
  for (const t of w.teams) {
    const stamp = ++w.stamp;
    let total = 0;
    for (let k = 0; k < t.locked.length; k++) {
      const v = playerPoints(w, t.locked[k], rng);
      if (chosen) chosen[t.locked[k]] = v;
      total += v;
    }
    for (const list of t.open) {
      for (let k = 0; k < list.length; k++) {
        const i = list[k];
        if (used[i] === stamp || !avail[i]) continue;
        used[i] = stamp;
        const v = playerPoints(w, i, rng);
        if (chosen) chosen[i] = v;
        total += v;
        break;
      }
    }
    out.set(t.id, total);
  }
  return out;
}

/** Draws the listed players' points for one run (correlated within NFL games), for the start/sit helper. */
export function drawPlayers(w: CompiledWeek, rng: Rng, idx: ArrayLike<number>, out: Float64Array) {
  runStamp++;
  for (let k = 0; k < idx.length; k++) out[idx[k]] = playerPoints(w, idx[k], rng);
}

/** One player's simulated points under the model, given he plays: n equally likely draws (stratified over the
 *  same skewed quantile table the simulation uses), so the result has no sampling noise. Correlation with other
 *  players doesn't change one player's own distribution, so this matches his draws inside the full simulation. */
export function playerDraws(p: SimPlayer, n = 4000): Float64Array {
  const out = new Float64Array(n);
  const q = Float64Array.from(Z_QUANTILES[p.pos] ?? Z_QUANTILES.WR);
  const floor = p.rest > 0 ? p.base + (p.pos === 'D/ST' ? -20 : -2) : -Infinity;
  for (let k = 0; k < n; k++) {
    if (p.scale <= 0) { out[k] = p.base + p.rest; continue; }
    const v = p.base + p.rest + p.scale * quantile(q, (k + 0.5) / n);
    out[k] = v > floor ? v : floor;
  }
  return out;
}
