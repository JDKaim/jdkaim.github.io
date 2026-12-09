// Calibration for the player-level simulation, measured on this league's 2026 season.
//
// Score shape: z = (actual - ESPN projection) / sqrt(projection), for every rostered player-week in
// Weeks 1-13 with a projection of at least 1 point (2,400 player-weeks). The spread of misses grows with
// the square root of the projection (checked across projection bands), so one table per position covers
// stars and depth players alike. The tables are 50 empirical quantiles: they keep the real shape
// (a floor near zero, a long boom tail) and ESPN's small average over-projection, so no extra bias term is needed.
// Regenerate with `node --env-file=.env dist/server/calibrate.js` (prints fresh tables).
export const Z_QUANTILES: Record<string, number[]> = {
  'QB': [-4.921, -4.473, -4.088, -3.898, -3.452, -3.258, -3.002, -2.873, -2.643, -2.517, -2.395, -2.263, -2.097, -1.884, -1.654, -1.497, -1.441, -1.353, -1.264, -1.149, -1.018, -0.872, -0.766, -0.671, -0.582, -0.39, -0.193, -0.055, 0.1, 0.297, 0.58, 0.701, 0.757, 0.918, 1.181, 1.444, 1.67, 1.783, 1.939, 2.083, 2.317, 2.492, 2.745, 2.97, 3.315, 3.588, 3.766, 4.118, 5.034, 6.005],
  'RB': [-3.561, -2.948, -2.755, -2.631, -2.534, -2.434, -2.355, -2.232, -2.173, -2.06, -1.977, -1.884, -1.783, -1.714, -1.642, -1.544, -1.484, -1.436, -1.388, -1.283, -1.185, -1.11, -1.014, -0.95, -0.838, -0.737, -0.637, -0.533, -0.404, -0.302, -0.122, -0.012, 0.114, 0.248, 0.402, 0.583, 0.792, 1.011, 1.31, 1.585, 1.704, 1.883, 2.216, 2.339, 2.788, 3.124, 3.614, 4.205, 5.085, 7.093],
  'WR': [-3.616, -3.057, -2.878, -2.658, -2.598, -2.491, -2.417, -2.317, -2.218, -2.153, -2.011, -1.93, -1.882, -1.771, -1.685, -1.563, -1.507, -1.44, -1.331, -1.229, -1.159, -1.063, -0.944, -0.833, -0.749, -0.636, -0.489, -0.345, -0.229, -0.092, 0.075, 0.263, 0.385, 0.483, 0.616, 0.861, 0.998, 1.246, 1.413, 1.61, 1.77, 2.03, 2.292, 2.589, 2.964, 3.244, 3.875, 4.362, 5.03, 6.999],
  'TE': [-3.028, -2.878, -2.62, -2.529, -2.45, -2.368, -2.268, -2.145, -2.069, -1.97, -1.894, -1.815, -1.763, -1.684, -1.583, -1.513, -1.49, -1.413, -1.341, -1.265, -1.123, -1.073, -1.03, -0.922, -0.814, -0.639, -0.549, -0.446, -0.268, -0.19, -0.029, 0.042, 0.203, 0.261, 0.39, 0.549, 0.634, 0.855, 1.06, 1.383, 1.598, 1.836, 2.113, 2.291, 2.669, 2.926, 3.599, 4.325, 5.018, 6.019],
  'K': [-3.422, -3.182, -2.885, -2.727, -2.526, -2.298, -2.178, -2.031, -1.808, -1.722, -1.661, -1.603, -1.47, -1.234, -1.065, -0.978, -0.93, -0.857, -0.804, -0.762, -0.681, -0.585, -0.506, -0.457, -0.447, -0.341, -0.232, -0.106, -0.02, 0.061, 0.196, 0.238, 0.491, 0.644, 0.692, 0.81, 0.919, 0.97, 1.173, 1.331, 1.608, 1.805, 1.835, 1.897, 2.25, 2.407, 2.666, 2.828, 3.472, 3.815],
  'D/ST': [-4.685, -3.635, -3.435, -3.073, -2.812, -2.649, -2.53, -2.35, -2.215, -2.144, -2.016, -1.861, -1.799, -1.668, -1.442, -1.314, -1.186, -1.122, -1.023, -0.724, -0.627, -0.498, -0.159, 0.007, 0.074, 0.113, 0.192, 0.309, 0.49, 0.614, 0.716, 0.799, 0.925, 1.065, 1.168, 1.394, 1.629, 1.744, 1.832, 1.934, 2.161, 2.598, 2.691, 2.902, 3.082, 3.236, 3.487, 4.398, 5.356, 6.916],
};

/**
 * Week-to-week correlation of player misses, measured from 2026 Weeks 1-13 weekly scores of all
 * 1,067 NFL players ESPN tracks (each player's score vs his own season average excluding that week).
 * 'same' = same NFL team, 'opp' = opponents in the same NFL game. Pairs not listed are treated as 0.
 */
export const PAIR_CORR: Record<string, number> = {
  'same:QB:WR': 0.19, 'same:QB:TE': 0.22, 'same:QB:RB': 0.03, 'same:QB:K': 0.08, 'same:QB:D/ST': -0.08,
  'same:RB:RB': -0.12, 'same:WR:WR': -0.08, 'same:TE:TE': -0.11, 'same:RB:WR': -0.03, 'same:RB:TE': -0.01,
  'same:K:WR': 0.08, 'same:K:TE': 0.04, 'same:D/ST:K': 0.16, 'same:D/ST:TE': -0.13, 'same:D/ST:WR': -0.04, 'same:D/ST:RB': 0.05,
  'same:QB:QB': -0.16,
  'opp:QB:QB': 0.18, 'opp:QB:TE': 0.12, 'opp:QB:WR': 0.05, 'opp:TE:TE': 0.15, 'opp:RB:RB': -0.06,
  'opp:RB:WR': 0.04, 'opp:RB:TE': 0.04, 'opp:QB:K': -0.06, 'opp:K:RB': -0.05,
  'opp:D/ST:QB': -0.32, 'opp:D/ST:RB': -0.21, 'opp:D/ST:TE': -0.17, 'opp:D/ST:WR': -0.16, 'opp:D/ST:K': -0.25,
};

export function pairCorr(rel: 'same' | 'opp', a: string, b: string): number {
  const [x, y] = [a, b].sort();
  return PAIR_CORR[`${rel}:${x}:${y}`] ?? 0;
}

/**
 * Chance a player suits up, by current ESPN status and how many weeks ahead the game is.
 * Weeks ahead = 0 is the current week before his game locks. These are priors, not measured here:
 * league-wide NFL rates for Questionable (~80% play), Doubtful (~25%), and a ~3% chance per week
 * that a healthy player misses the next game.
 */
export function availability(status: string | null | undefined, weeksAhead: number): number {
  const s = status ?? 'ACTIVE';
  const k = Math.max(0, weeksAhead);
  switch (s) {
    case 'QUESTIONABLE': return k === 0 ? 0.8 : 0.93;
    case 'DOUBTFUL': return k === 0 ? 0.25 : k === 1 ? 0.7 : 0.85;
    case 'OUT': return k === 0 ? 0 : k === 1 ? 0.45 : k === 2 ? 0.65 : 0.75;
    case 'INJURY_RESERVE': return k === 0 ? 0 : k === 1 ? 0.1 : k === 2 ? 0.2 : 0.3;
    case 'SUSPENSION': return 0;
    // Healthy players: a small new-injury risk that accumulates (the sim reuses one draw per player
    // across weeks, so a player who goes down in one week stays down in the later ones).
    default: return Math.max(0.94, 0.99 - 0.015 * k);
  }
}

/** Inverse CDF of a position's miss distribution, interpolating the quantile table (linear tails). */
export function zQuantile(pos: string, u: number): number {
  const q = Z_QUANTILES[pos] ?? Z_QUANTILES.WR;
  const n = q.length;
  const x = u * n - 0.5;
  if (x <= 0) return q[0] + x * (q[1] - q[0]);
  if (x >= n - 1) return q[n - 1] + (x - (n - 1)) * (q[n - 1] - q[n - 2]);
  const i = Math.floor(x);
  return q[i] + (x - i) * (q[i + 1] - q[i]);
}

/** Position-wide spread of z (std dev), used to scale per-player volatility. */
export const Z_SD: Record<string, number> = { QB: 2.6, RB: 2.29, WR: 2.34, TE: 2.13, K: 1.78, 'D/ST': 2.48 };
