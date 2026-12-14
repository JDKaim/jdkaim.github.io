// Builds per-week simulation plans from ESPN roster data.
import { availability, pairCorr } from './calib.js';
import { cholesky, fillInId, fits, type SimPlayer, type Slot, type TeamWeekPlan, type WeekPlan, LINEUP } from './engine.js';
import { POS, playerLine, type Ctx } from './model.js';
import { expectedTierPoints, tierPart, TIER_IDS } from './dst.js';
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

/**
 * Our projection leans on recent form for QBs and defenses only: in a backtest of Weeks 4-13 (1,599 player-games),
 * blending 20% of (last-4-game average x opponent's defense factor) into ESPN's number helped those two positions
 * slightly and hurt the others, where ESPN's projection was best left alone.
 */
const FORM_WEIGHT: Record<string, number> = { QB: 0.2, 'D/ST': 0.2 };

/**
 * Live usage: opportunities so far (pass attempts + carries for QBs, carries + targets otherwise) against ESPN's
 * projected opportunities for the share of the game played. A player seeing more work than expected gets a higher
 * projection for the rest of the game, and less work a lower one. Trust grows as the game goes on, with a two-opportunity
 * prior so one early target doesn't swing it, and the effect is capped at -40% / +50%. Fantasy points so far
 * aren't used for this: touchdowns are too random to say anything about the rest of the game.
 */
export function usageFactor(pos: string, projStats: any, actStats: any, frac: number): number {
  if (!projStats || !actStats || !['QB', 'RB', 'WR', 'TE'].includes(pos)) return 1;
  const keys = pos === 'QB' ? ['0', '23'] : ['23', '58'];
  const po = keys.reduce((s, k) => s + (Number(projStats[k]) || 0), 0);
  const ao = keys.reduce((s, k) => s + (Number(actStats[k]) || 0), 0);
  const played = 1 - frac;
  if (played < 0.05 || po < 1) return 1;
  const ratio = (ao + 2) / (po * played + 2);
  return Math.min(1.5, Math.max(0.6, Math.pow(ratio, Math.min(0.7, played))));
}

/**
 * Live game script: the score and time left change how a team plays the rest of the game. A team ahead runs the ball
 * and burns clock; a team behind throws on almost every down. Pressure is the margin relative to what's still
 * catchable (about a touchdown plus 4 points per remaining quarter), capped at +-2. Passing positions (QB, WR, TE) on
 * a trailing team get up to +35% of their remaining projection, on a leading team down to -30%; RBs move the other
 * way by about half as much. With a lead of 21+ in the last ~quarter there's a real chance the starters sit, so a
 * leading team's QB keeps 70% of what's left (skill players 85%). These are standard NFL tendencies, not fitted to
 * our own data (there's no play-by-play history to fit them on), so they're kept deliberately moderate.
 */
export function scriptFactor(pos: string, margin: number, frac: number): number {
  if (frac <= 0 || frac >= 1) return 1;
  const pressure = Math.max(-2, Math.min(2, margin / (7 + 28 * frac)));
  let f = 1;
  if (pos === 'QB' || pos === 'WR' || pos === 'TE') f = Math.min(1.35, Math.max(0.7, 1 - 0.25 * pressure));
  else if (pos === 'RB') f = Math.min(1.15, Math.max(0.85, 1 + 0.1 * pressure));
  if (margin >= 21 && frac <= 0.3 && ['QB', 'RB', 'WR', 'TE'].includes(pos)) f *= pos === 'QB' ? 0.7 : 0.85;
  return f;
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

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const FILL_POS: SimPlayer['pos'][] = ['QB', 'RB', 'WR', 'TE', 'K', 'D/ST'];

export function buildWeekPlan(o: PlanOptions): WeekPlan {
  const { sp, csp, ctx, season } = o;
  const weeksAhead = sp - csp;
  // Betting lines: how many points sportsbooks expect each NFL team to score, relative to the week's average.
  const lines = o.fixedLineups ? undefined : ctx.lines?.get(sp);
  const avgImplied = lines?.size ? [...lines.values()].reduce((a, b) => a + b, 0) / lines.size : 0;
  /** Scales a projection by the game's expected scoring. ESPN's weekly numbers already lean on the lines, so they get a lighter touch. */
  const lineFactor = (pos: string, own: number, opp: number | null, light: boolean) => {
    if (!lines || !avgImplied) return 1;
    const ref = pos === 'D/ST' ? (opp != null ? lines.get(opp) : undefined) : lines.get(own);
    if (ref == null) return 1;
    const ratio = pos === 'D/ST' ? avgImplied / ref : ref / avgImplied;
    return clamp(Math.pow(ratio, light ? 0.35 : 0.7), 0.85, 1.15);
  };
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
      let proj: number;
      let lineF = 1, form = 1;
      if (weekProj != null) {
        lineF = lineFactor(pos, p.proTeamId, oppId, true);
        proj = weekProj * lineF;
        const recent = season.recent?.get(p.id);
        const fw = FORM_WEIGHT[pos] ?? 0;
        if (fw && recent != null && proj > 0) {
          const def = oppId != null ? season.defense.get(`${oppId}:${pos}`) ?? 1 : 1;
          const blended = proj + fw * (recent * def * lineF - proj);
          form = blended / proj;
          proj = blended;
        }
      } else {
        // No weekly projection yet: ESPN's rest-of-season average (which already tracks role changes and injuries;
        // raw recent scoring was tested and rejected because injury exits drag it down), adjusted for the opponent
        // and the betting line.
        const usage = restOfSeasonAvg(p, ctx.season);
        proj = usage * (oppId != null ? season.defense.get(`${oppId}:${pos}`) ?? 1 : 1) * lineFactor(pos, p.proTeamId, oppId, false);
      }
      if (!game) proj = 0;
      const k = season.vol.get(p.id) ?? 1;
      const isStarter = SLOT_OF[e.lineupSlotId] != null;

      let base = 0, rest = proj, frac = 1, pAvail = game ? availability(p.injuryStatus, weeksAhead) : 0;
      let started = false;
      let usage = 1, script = 1;
      if (!o.fixedLineups && sp === csp && game) {
        const line = playerLine(e, sp, ctx);
        if (line.game.state === 'live' || line.game.state === 'final') {
          started = true;
          base = line.points;
          frac = line.game.fracRemaining;
          if (line.game.state === 'live') {
            usage = usageFactor(pos, statFor(p, 1, sp)?.stats, statFor(p, 0, sp)?.stats, frac);
            const sc = ctx.live.get(game.id)?.scores;
            const own = sc?.get(p.proTeamId), opp = oppId != null ? sc?.get(oppId) : undefined;
            if (own != null && opp != null) script = scriptFactor(pos, own - opp, frac);
          }
          rest = frac * proj * usage * script;
          if (pos === 'D/ST' && line.game.state === 'live' && ctx.dstScore) {
            // Bank only real defensive plays; the points/yards-allowed tiers count at their expected final value.
            const now = statFor(p, 0, sp), pj = statFor(p, 1, sp);
            const value = (id: number) => ctx.dstScore!({ [id]: 1 });
            const tierNow = TIER_IDS.reduce((t, id) => t + (now?.stats?.[id] ?? 0) * value(id), 0);
            const espnProj = pj?.appliedTotal ?? 0;
            const projTier = tierPart(pj?.appliedStats);
            const bankedShare = espnProj > 0 ? Math.max(0, espnProj - projTier) / espnProj : 0.7;
            const oppPts = (oppId != null ? lines?.get(oppId) : undefined) ?? pj?.stats?.[120] ?? 21;
            const oppYds = pj?.stats?.[127] ?? 330;
            const tierEnd = expectedTierPoints(now?.stats?.[120] ?? 0, now?.stats?.[127] ?? 0, frac, oppPts, oppYds, value);
            rest = frac * proj * bankedShare * script + (tierEnd - tierNow);
          }
          pAvail = 1;
        }
      }
      if (o.fixedLineups) pAvail = 1;
      const i = players.length;
      players.push({ id: p.id, pos, name: p.fullName, team: teamId, nfl: pt?.abbrev ?? 'FA', base, rest, scale: rest > 0 || (pos === 'D/ST' && frac > 0) ? Math.sqrt(Math.max(proj * usage * script, 1)) * k * Math.sqrt(frac) : 0, pAvail,
        proj, frac, espn: weekProj ?? undefined, adj: { line: lineF, form, usage, script }, status: p.injuryStatus ?? undefined, starter: isStarter, slot: SLOT_OF[e.lineupSlotId], opp: oppId != null ? ctx.pro.get(oppId)?.abbrev : undefined });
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
    // Last resort for a slot nobody on the roster can fill (byes, injuries): a free-agent pickup at replacement level.
    if (!o.fixedLineups && open.length) {
      for (const pos of FILL_POS) {
        const proj = season.replacement.get(pos);
        if (!proj || proj <= 0) continue;
        // One pickup per open slot he could fill (two RBs on bye need two pickups).
        const need = open.filter((slot) => fits(pos, slot)).length;
        for (let copy = 0; copy < need; copy++) {
          const i = players.length;
          players.push({ id: fillInId(teamId, FILL_POS.indexOf(pos) + 6 * copy), pos, name: 'Free-agent pickup', team: teamId, nfl: 'FA', base: 0, rest: proj, scale: Math.sqrt(Math.max(proj, 1)), pAvail: 1 });
          meta.push({ team: teamId, nflGame: null, proTeam: 0 });
          candidates.push({ i, proj });
        }
      }
    }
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
