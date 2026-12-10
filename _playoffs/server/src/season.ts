// Season-level calibration computed from live data: each player's own volatility and each
// defense's strength against each position.
import { POS } from './model.js';
import { Z_SD } from './calib.js';
import type { ProTeam } from './model.js';

export interface SeasonInfo {
  /** Multiplier on the position-wide spread for a player (1 = typical). */
  vol: Map<number, number>;
  /** Points allowed to a position by a defense relative to league average, keyed `${proTeamId}:${pos}`. */
  defense: Map<string, number>;
  /** Replacement level by position: what the third-best free agent has averaged lately. */
  replacement: Map<string, number>;
  /** Each player's average over his last 4 games (at least 3 played), for our own projection. */
  recent: Map<number, number>;
}

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const variance = (xs: number[]) => { const m = mean(xs); return xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length; };
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function computeSeason(pool: any, pro: Map<number, ProTeam>, lastWeek: number, season: number): SeasonInfo {
  const vol = new Map<number, number>();
  const recent = new Map<number, number>();
  const faByPos = new Map<string, number[]>();
  const zByPos = new Map<string, number[][]>();
  const opp = (team: number, week: number) => {
    const g = pro.get(team)?.games[week]?.[0];
    return g ? (g.home === team ? g.away : g.home) : null;
  };
  // pointsAllowed[`${def}:${pos}`][week] = total fantasy points by that position against the defense
  const allowed = new Map<string, Map<number, number>>();
  const players: { id: number; pos: string; z: number[] }[] = [];

  for (const e of pool.players ?? []) {
    const p = e.player ?? {};
    const pos = POS[p.defaultPositionId];
    if (!pos) continue;
    const weekly = new Map<number, number>();
    for (const s of p.stats ?? []) {
      if (s.statSourceId === 0 && s.statSplitTypeId === 1 && s.seasonId === season && s.scoringPeriodId >= 1 && s.scoringPeriodId <= lastWeek) weekly.set(s.scoringPeriodId, s.appliedTotal);
    }
    const last = [...weekly].filter(([w]) => w > lastWeek - 4).map(([, v]) => v);
    const played = [...weekly].sort((a, b) => a[0] - b[0]).slice(-4).map(([, v]) => v);
    if (played.length >= 3) recent.set(p.id, mean(played));
    if (e.onTeamId === 0 && last.length >= 2) {
      if (!faByPos.has(pos)) faByPos.set(pos, []);
      faByPos.get(pos)!.push(mean(last));
    }
    for (const [w, pts] of weekly) {
      const d = opp(p.proTeamId, w);
      if (d == null) continue;
      const key = `${d}:${pos}`;
      if (!allowed.has(key)) allowed.set(key, new Map());
      const m = allowed.get(key)!;
      m.set(w, (m.get(w) ?? 0) + pts);
    }
    const vals = [...weekly.values()];
    if (vals.length < 4) continue;
    const total = vals.reduce((s, x) => s + x, 0);
    if (total / vals.length < 3) continue;
    const z = vals.map((a) => { const loo = (total - a) / (vals.length - 1); return (a - loo) / Math.sqrt(Math.max(loo, 2)); });
    players.push({ id: p.id, pos, z });
    if (!zByPos.has(pos)) zByPos.set(pos, []);
    zByPos.get(pos)!.push(z);
  }

  // Shrink each player's own spread toward his position's (6 weeks of prior weight).
  const posVar = new Map([...zByPos].map(([pos, lists]) => [pos, mean(lists.map(variance))]));
  for (const pl of players) {
    const V = posVar.get(pl.pos) ?? (Z_SD[pl.pos] ?? 2.3) ** 2;
    const n = pl.z.length;
    const shrunk = (n * variance(pl.z) + 6 * V) / (n + 6);
    vol.set(pl.id, clamp(Math.sqrt(shrunk / V), 0.7, 1.4));
  }

  // Defense factors, shrunk toward 1 (8 games of prior weight).
  const defense = new Map<string, number>();
  const byPos = new Map<string, number[]>();
  for (const [key, weeks] of allowed) {
    const pos = key.split(':')[1];
    if (!byPos.has(pos)) byPos.set(pos, []);
    byPos.get(pos)!.push(...weeks.values());
  }
  const leagueAvg = new Map([...byPos].map(([pos, xs]) => [pos, mean(xs)]));
  for (const [key, weeks] of allowed) {
    const pos = key.split(':')[1];
    const avg = leagueAvg.get(pos)!;
    if (!avg) continue;
    const n = weeks.size;
    const raw = mean([...weeks.values()]) / avg;
    defense.set(key, clamp(1 + (raw - 1) * (n / (n + 8)), 0.8, 1.2));
  }
  const replacement = new Map([...faByPos].map(([pos, xs]) => [pos, xs.sort((a, b) => b - a)[Math.min(2, xs.length - 1)]]));
  return { vol, defense, replacement, recent };
}
