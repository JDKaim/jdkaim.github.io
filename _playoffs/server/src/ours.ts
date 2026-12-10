// Our projections beside ESPN's: kept per week (frozen at kickoff, for the accuracy scorecard) and added to box scores.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isFillIn, type WeekPlan } from './engine.js';
import type { TeamBox } from './types.js';

/** Scoring period -> player id -> [our projection, ESPN's projection (null if none)], as of each player's kickoff. */
export type Snap = Record<string, Record<string, [number, number | null]>>;

const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;

export const snapName = (season: number) => `projections-${season}.json`;

export function loadSnap(dataDir: string, season: number): Snap {
  const file = join(dataDir, snapName(season));
  try {
    const v = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export function saveSnap(dataDir: string, season: number, snap: Snap) {
  writeFileSync(join(dataDir, snapName(season)), JSON.stringify(snap));
}

/**
 * Records this week's projections. Until a player's game starts his entry follows the latest numbers; after that it
 * stays as it was at kickoff (a player first seen mid-game gets his full-game projection, which ignores live usage).
 */
export function updateSnap(snap: Snap, plan: WeekPlan) {
  const week = (snap[plan.sp] ??= {});
  for (const p of plan.players) {
    if (isFillIn(p.id) || p.team == null || p.proj == null) continue;
    const pre = (p.frac ?? 1) >= 1 && p.base === 0;
    if (pre || !week[p.id]) week[p.id] = [r1(p.proj), p.espn != null ? r1(p.espn) : null];
  }
}

/** Adds our projection to every player line, and our team total to each box. */
export function annotateBoxes(boxes: Iterable<TeamBox>, csp: number, plan: WeekPlan | undefined, snap: Snap) {
  const cur = new Map((plan?.players ?? []).filter((p) => !isFillIn(p.id)).map((p) => [p.id, p]));
  for (const b of boxes) {
    const saved = snap[b.scoringPeriod] ?? {};
    for (const l of [...b.starters, ...b.bench]) {
      const p = b.scoringPeriod === csp ? cur.get(l.id) : undefined;
      if (p?.proj != null) {
        l.ours = r1(p.proj);
        l.oursLive = r1(l.game.state === 'final' ? l.points : p.base + p.rest);
      } else if (saved[l.id]) {
        l.ours = saved[l.id][0];
        l.oursLive = b.scoringPeriod < csp || l.game.state === 'final' ? l.points : l.ours;
      }
    }
    let total = 0, ok = true;
    for (const l of b.starters) {
      if (l.oursLive != null) total += l.oursLive;
      else if (l.game.state === 'bye' || l.game.state === 'none') total += l.points;
      else ok = false;
    }
    b.ourProjected = ok ? r2(total) : undefined;
  }
}
