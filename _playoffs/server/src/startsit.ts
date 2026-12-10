// Start/sit accuracy for the season, like Sleeper's lineup efficiency: each week's score against the best lineup the
// same roster could have started (with hindsight), from the weekly recaps.
import type { Recap } from './types.js';

export interface StartSitCall { week: number; teamId: number; left: number; costly: boolean; benched: { id: number; name: string; pos: string; pro: string; points: number } | null; started: { id: number; name: string; pos: string; points: number } | null }
export interface StartSitTeam {
  team: number;
  weeks: number;
  points: number;
  optimal: number;
  /** points / optimal. */
  pct: number;
  /** Weeks with nothing left on the bench (under half a point). */
  perfect: number;
  /** Losses the best lineup would have turned into wins. */
  costly: number;
  /** Each week: [week, points, optimal, result: 1 won, 0 lost, 2 lost but the best lineup would have won, -1 none]. */
  byWeek: [number, number, number, number][];
}
export interface StartSit { through: number; teams: StartSitTeam[]; calls: StartSitCall[] }

const r1 = (x: number) => Math.round(x * 10) / 10;

export function buildStartSit(recaps: unknown[]): StartSit | null {
  const teams = new Map<number, StartSitTeam>();
  const calls: StartSitCall[] = [];
  let through = 0;
  for (const raw of recaps) {
    const r = raw as Recap | null;
    if (!r?.complete || !Array.isArray(r.games) || !Number.isFinite(r.week)) continue;
    through = Math.max(through, r.week);
    for (const g of r.games) {
      for (const home of [true, false]) {
        const id = home ? g.homeId : g.awayId;
        if (id == null || !Number.isFinite(id)) continue;
        const pts = Number(home ? g.homePoints : g.awayPoints), opt = Number(home ? g.homeOptimal : g.awayOptimal);
        if (!Number.isFinite(pts) || !Number.isFinite(opt) || opt <= 0) continue;
        const opp = g.awayId == null ? null : Number(home ? g.awayPoints : g.homePoints);
        const t = teams.get(id) ?? { team: id, weeks: 0, points: 0, optimal: 0, pct: 0, perfect: 0, costly: 0, byWeek: [] };
        teams.set(id, t);
        const best = Math.max(opt, pts);
        t.weeks++; t.points += pts; t.optimal += best;
        if (best - pts < 0.5) t.perfect++;
        const costly = opp != null && pts < opp && best > opp;
        if (costly) t.costly++;
        t.byWeek.push([r.week, r1(pts), r1(best), opp == null ? -1 : pts > opp ? 1 : costly ? 2 : 0]);
      }
    }
    for (const b of r.blunders ?? []) {
      if (!b || b.left < 1) continue;
      calls.push({
        week: r.week, teamId: b.teamId, left: r1(b.left), costly: !!b.costly,
        benched: b.benchStar ? { id: b.benchStar.id, name: b.benchStar.name, pos: b.benchStar.pos, pro: b.benchStar.proTeam ?? '', points: r1(b.benchStar.points) } : null,
        started: b.benchedFor ? { id: b.benchedFor.id, name: b.benchedFor.name, pos: b.benchedFor.pos, points: r1(b.benchedFor.points) } : null,
      });
    }
  }
  if (!teams.size) return null;
  const list = [...teams.values()].map((t) => ({ ...t, points: r1(t.points), optimal: r1(t.optimal), pct: t.optimal > 0 ? Math.round((t.points / t.optimal) * 1000) / 1000 : 0 }));
  list.sort((a, b) => b.pct - a.pct);
  calls.sort((a, b) => Number(b.costly) - Number(a.costly) || b.left - a.left);
  return { through, teams: list, calls: calls.slice(0, 12) };
}
