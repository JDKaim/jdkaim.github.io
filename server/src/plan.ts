// Builds per-week simulation plans from ESPN roster data.
import { availability, pairCorr } from './calib.js';
import { cholesky, type SimPlayer, type Slot, type TeamWeekPlan, type WeekPlan, LINEUP } from './engine.js';
import { POS, playerLine, type Ctx } from './model.js';
import type { SeasonInfo } from './season.js';

const SLOT_OF: Record<number, Slot> = { 0: 'QB', 2: 'RB', 4: 'WR', 6: 'TE', 16: 'D/ST', 17: 'K', 23: 'FLEX' };
const IR_SLOT = 21;

const statFor = (p: any, source: 0 | 1, sp: number) =>
  p.stats?.find((s: any) => s.statSourceId === source && s.scoringPeriodId === sp && s.statSplitTypeId === 1);

function restOfSeasonAvg(p: any, season: number): number {
  const ros = p.stats?.find((s: any) => s.statSourceId === 1 && s.seasonId === season && s.statSplitTypeId === 2);
  if (ros?.appliedAverage != null) return ros.appliedAverage;
  const act = p.stats?.find((s: any) => s.statSourceId === 0 && s.seasonId === season && s.statSplitTypeId === 0);
  return act?.appliedAverage ?? 0;
}

export interface PlanOptions {
  sp: number;
  /** The scoring period currently in progress (or about to start). */
  csp: number;
  entriesByTeam: Map<number, any[]>;
  ctx: Ctx;
  season: SeasonInfo;
  /** Backtest mode: everyone's actual starters are fixed, nothing has happened yet. */
  fixedLineups?: boolean;
}

export function buildWeekPlan(o: PlanOptions): WeekPlan {
  const { sp, csp, ctx, season } = o;
  const weeksAhead = sp - csp;
  const players: SimPlayer[] = [];
  const meta: { team: number; nflGame: number | null; proTeam: number }[] = [];
  const teams: Record<number, TeamWeekPlan> = {};

  for (const [teamId, entries] of o.entriesByTeam) {
    const locked: number[] = [];
    const open: Slot[] = [...LINEUP];
    const starters: { i: number; proj: number }[] = [];
    const bench: { i: number; proj: number }[] = [];
    for (const e of entries) {
      if (e.lineupSlotId === IR_SLOT) continue;
      const p = e.playerPoolEntry?.player ?? {};
      const pos = POS[p.defaultPositionId];
      if (!pos) continue;
      const pt = ctx.pro.get(p.proTeamId);
      const game = pt?.games[sp]?.[0] ?? null;
      const oppId = game ? (game.home === p.proTeamId ? game.away : game.home) : null;
      const weekProj = statFor(p, 1, sp)?.appliedTotal;
      let proj = weekProj ?? restOfSeasonAvg(p, ctx.season) * (oppId != null ? season.defense.get(`${oppId}:${pos}`) ?? 1 : 1);
      if (!game) proj = 0;
      const k = season.vol.get(p.id) ?? 1;
      const isStarter = SLOT_OF[e.lineupSlotId] != null;

      let base = 0, rest = proj, frac = 1, pAvail = game ? availability(p.injuryStatus, weeksAhead) : 0;
      let started = false;
      if (!o.fixedLineups && sp === csp && game) {
        const line = playerLine(e, sp, ctx);
        if (line.game.state === 'live' || line.game.state === 'final') {
          started = true;
          base = line.points;
          frac = line.game.fracRemaining;
          rest = frac * proj;
          pAvail = 1;
        }
      }
      if (o.fixedLineups) pAvail = 1;
      const i = players.length;
      players.push({ id: p.id, pos, name: p.fullName, team: teamId, nfl: pt?.abbrev ?? 'FA', base, rest, scale: rest > 0 ? Math.sqrt(Math.max(proj, 1)) * k * Math.sqrt(frac) : 0, pAvail });
      meta.push({ team: teamId, nflGame: game?.id ?? null, proTeam: p.proTeamId });

      if (o.fixedLineups) {
        if (isStarter) { locked.push(i); open.splice(open.indexOf(SLOT_OF[e.lineupSlotId]), 1); }
      } else if (started) {
        // Locked by ESPN: starters count, bench players can no longer be moved in.
        if (isStarter) {
          locked.push(i);
          const at = open.indexOf(SLOT_OF[e.lineupSlotId]);
          if (at >= 0) open.splice(at, 1);
        }
      } else if (sp === csp && isStarter) {
        starters.push({ i, proj });
      } else {
        bench.push({ i, proj });
      }
    }
    // This week the manager's own starters come first (their choice stands unless a player sits);
    // later weeks are set by projection.
    const byProj = (a: { proj: number }, b: { proj: number }) => b.proj - a.proj;
    const candidates = sp === csp ? [...starters.sort(byProj), ...bench.sort(byProj)] : [...starters, ...bench].sort(byProj);
    teams[teamId] = { locked, open, candidates: candidates.map((c) => c.i) };
  }

  // One correlated group per NFL game.
  const byGame = new Map<number, number[]>();
  players.forEach((p, i) => {
    const g = meta[i].nflGame;
    if (g == null || p.scale <= 0) return;
    if (!byGame.has(g)) byGame.set(g, []);
    byGame.get(g)!.push(i);
  });
  const groups = [...byGame.values()]
    .filter((idx) => idx.length > 1)
    .map((idx) => {
      const corr = idx.map((a) => idx.map((b) => {
        if (a === b) return 1;
        if (players[a].id === players[b].id) return 1;
        const rel = meta[a].proTeam === meta[b].proTeam ? 'same' : 'opp';
        return pairCorr(rel, players[a].pos, players[b].pos);
      }));
      return { idx, chol: cholesky(corr) };
    });
  return { sp, players, teams, groups };
}
