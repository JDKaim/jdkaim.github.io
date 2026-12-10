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
    // Recaps come from our own cache or site, but check the shape anyway: a bad entry is skipped, not drawn as NaN.
    const okP = (p: any) => p && Number.isInteger(p.id) && typeof p.name === 'string' && typeof p.pos === 'string' && Number.isFinite(p.points);
    for (const b of Array.isArray(r.blunders) ? r.blunders : []) {
      if (!b || !Number.isInteger(b.teamId) || !Number.isFinite(b.left) || b.left < 1 || !okP(b.benchStar) || !okP(b.benchedFor)) continue;
      const bs = b.benchStar!, bf = b.benchedFor!;
      calls.push({
        week: r.week, teamId: b.teamId, left: r1(b.left), costly: !!b.costly,
        benched: { id: bs.id, name: bs.name, pos: bs.pos, pro: typeof bs.proTeam === 'string' ? bs.proTeam : '', points: r1(bs.points) },
        started: { id: bf.id, name: bf.name, pos: bf.pos, points: r1(bf.points) },
      });
    }
  }
  if (!teams.size) return null;
  const raw = [...teams.values()].map((t) => ({ t, e: t.optimal > 0 ? t.points / t.optimal : 0 }));
  raw.sort((a, b) => b.e - a.e || (a.t.optimal - a.t.points) - (b.t.optimal - b.t.points));
  const list = raw.map(({ t, e }) => ({ ...t, points: r1(t.points), optimal: r1(t.optimal), pct: Math.round(e * 1000) / 1000 }));
  const swap = (c: StartSitCall) => (c.benched?.points ?? 0) - (c.started?.points ?? 0);
  calls.sort((a, b) => swap(b) - swap(a) || b.left - a.left);
  return { through, teams: list, calls: calls.slice(0, 12) };
}
