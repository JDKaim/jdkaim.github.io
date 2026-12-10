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
    return cleanSnap(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
  } catch {
    return {};
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** Keeps only well-formed entries (week number -> player id -> [ours, ESPN or null]), so a bad file can't stop a run. */
export function cleanSnap(v: unknown): Snap {
  const out: Snap = {};
  if (!isObj(v)) return out;
  for (const [sp, week] of Object.entries(v)) {
    if (!/^\d{1,2}$/.test(sp) || !isObj(week)) continue;
    const w: Snap[string] = {};
    for (const [id, e] of Object.entries(week)) {
      if (/^-?\d{1,9}$/.test(id) && Array.isArray(e) && e.length === 2 && num(e[0]) && (e[1] === null || num(e[1]))) w[id] = [e[0], e[1]];
    }
    out[sp] = w;
  }
  return out;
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
        // Once his game is on, the projection stays as it was at kickoff (the scorecard judges that one).
        l.ours = l.game.state !== 'pre' && saved[l.id] ? saved[l.id][0] : r1(p.proj);
        l.oursLive = r1(l.game.state === 'final' ? l.points : p.base + p.rest);
      } else if (saved[l.id]) {
        l.ours = saved[l.id][0];
        l.oursLive = b.scoringPeriod < csp || l.game.state === 'final' ? l.points : l.ours;
      }
    }
    let total = 0, ok = true;
    for (const l of b.starters) {
      // Before kickoff a starter counts by his chance of playing (a doubtful star shouldn't carry his team's total).
      const pPlay = b.scoringPeriod === csp && l.game.state === 'pre' ? cur.get(l.id)?.pAvail ?? 1 : 1;
      if (l.oursLive != null) total += l.oursLive * pPlay;
      else if (l.game.state === 'bye' || l.game.state === 'none') total += l.points;
      else ok = false;
    }
    b.ourProjected = ok ? r2(total) : undefined;
  }
}
