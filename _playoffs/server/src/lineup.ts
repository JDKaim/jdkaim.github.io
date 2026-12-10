// Start/sit helper: for each team that can still change its lineup this week, which swaps raise its chance of
// winning the matchup. Uses the simulation's own player model (same projections, skewed scores and NFL-game
// correlation), with common random numbers so the lineups are compared on identical simulated weeks.
import { compileWeek, drawPlayers, fits, isFillIn, makeRng, type Slot, type WeekPlan } from './engine.js';
import type { LineupAdvice, LineupMove, LineupMovePlayer } from './types.js';

export interface LineupMatch {
  matchupId: string;
  a: number;
  b: number;
  /** Points already banked from the matchup's earlier weeks. */
  fixed: Record<number, number>;
}

type Lineup = { slot: Slot; i: number }[]; // i = -1: empty slot

const RUNS = 12000;
const MIN_GAIN = 0.01; // a swap has to add a full point of win chance to be advice; smaller is a coin flip
const r1 = (x: number) => Math.round(x * 10) / 10;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** A later week of a multi-week matchup, as a normal: the best lineup by projection, its mean and spread. */
function laterWeek(plan: WeekPlan, teamId: number) {
  const t = plan.teams[teamId];
  if (!t) return { mean: 0, sd: 0 };
  const used = new Set<number>();
  let mean = 0, v = 0;
  const open = [...t.open].sort((a, b) => (a === 'FLEX' ? 1 : 0) - (b === 'FLEX' ? 1 : 0));
  for (const i of t.locked) { const p = plan.players[i]; mean += p.base + p.rest; v += p.scale ** 2; }
  for (const slot of open) {
    const i = t.candidates.find((c) => !used.has(c) && plan.players[c].pAvail > 0 && fits(plan.players[c].pos, slot));
    if (i == null) continue;
    used.add(i);
    const p = plan.players[i];
    mean += p.pAvail * (p.base + p.rest);
    v += p.scale ** 2;
  }
  return { mean, sd: Math.sqrt(v) };
}

export function lineupAdvice(plan: WeekPlan, later: WeekPlan[], matches: LineupMatch[], seed = 20261210): LineupAdvice[] {
  const w = compileWeek(plan);
  const P = plan.players;
  const out: LineupAdvice[] = [];
  const who = (i: number): LineupMovePlayer => ({ id: P[i].id, name: P[i].name ?? '', pos: P[i].pos, ours: r1(P[i].proj ?? P[i].rest), espn: P[i].espn != null ? r1(P[i].espn!) : null });

  for (const mt of matches) {
    const sides = [mt.a, mt.b].map((teamId) => {
      const t = plan.teams[teamId];
      if (!t) return null;
      const starters = t.candidates.filter((i) => P[i].starter && !isFillIn(P[i].id));
      const bench = t.candidates.filter((i) => !P[i].starter && !isFillIn(P[i].id));
      const fill = t.candidates.filter((i) => isFillIn(P[i].id));
      // The lineup as set: each open slot gets the starter ESPN has there (an unfilled slot stays empty).
      const lineup: Lineup = [];
      const left = [...starters];
      for (const slot of [...t.open].sort((a, b) => (a === 'FLEX' ? 1 : 0) - (b === 'FLEX' ? 1 : 0))) {
        const k = left.findIndex((i) => P[i].slot === slot);
        lineup.push({ slot, i: k >= 0 ? left.splice(k, 1)[0] : -1 });
      }
      const extra = later.map((lp) => laterWeek(lp, teamId));
      return { teamId, t, bench, backup: [...bench, ...fill], lineup, extra, fixed: mt.fixed[teamId] ?? 0, all: [...t.locked, ...t.candidates] };
    });
    if (!sides[0] || !sides[1]) continue;
    const idx = Int32Array.from(new Set(sides.flatMap((s) => s!.all)));

    // Swaps for one side's lineup: a bench player takes a starter's slot directly, or takes FLEX while the FLEX
    // starter slides into the benched player's slot.
    const movesFor = (lu: Lineup, bench: number[]) => {
      const res: { lineup: Lineup; inI: number; outI: number }[] = [];
      const inLu = new Set(lu.map((x) => x.i));
      const flex = lu.findIndex((x) => x.slot === 'FLEX');
      for (const b of bench) {
        if (inLu.has(b) || P[b].pAvail <= 0 || (P[b].proj ?? 0) <= 0) continue;
        for (let k = 0; k < lu.length; k++) {
          if (fits(P[b].pos, lu[k].slot)) res.push({ lineup: lu.map((x, j) => (j === k ? { ...x, i: b } : x)), inI: b, outI: lu[k].i });
          else if (flex >= 0 && k !== flex && fits(P[b].pos, 'FLEX') && lu[flex].i >= 0 && fits(P[lu[flex].i].pos, lu[k].slot)) {
            res.push({ lineup: lu.map((x, j) => (j === k ? { ...x, i: lu[flex].i } : j === flex ? { ...x, i: b } : x)), inI: b, outI: lu[k].i });
          }
        }
      }
      return res;
    };

    const pts = new Float64Array(P.length);
    const avail = new Uint8Array(P.length);
    const usedStamp = new Int32Array(P.length);
    let stamp = 0;
    /** A lineup's score this run. A starter who sits (a questionable player inactive) is replaced by the best available
     *  bench player, as in the simulation. For the team being advised, a starter already ruled out (or on a bye) scores
     *  nothing, as on ESPN, so the helper flags him; the opponent is assumed to fix that (fixOut). */
    const score = (side: NonNullable<(typeof sides)[0]>, lu: Lineup, fixOut: boolean) => {
      let total = 0;
      for (const i of side.t.locked) total += pts[i];
      const st = ++stamp;
      for (const x of lu) if (x.i >= 0) usedStamp[x.i] = st;
      for (const x of lu) {
        if (x.i < 0) continue;
        if (avail[x.i]) { total += pts[x.i]; continue; }
        if (P[x.i].pAvail <= 0 && !fixOut) continue;
        for (const c of side.backup) {
          if (usedStamp[c] === st || !avail[c] || !fits(P[c].pos, x.slot)) continue;
          usedStamp[c] = st;
          total += pts[c];
          break;
        }
      }
      return total;
    };

    // The simulated weeks, drawn once and shared by every lineup compared (common random numbers): each player's
    // availability and points, and each side's points from the matchup's other weeks.
    const n = idx.length;
    const drawnPts = new Float64Array(RUNS * n), drawnAvail = new Uint8Array(RUNS * n), drawnExtra = new Float64Array(RUNS * 2);
    {
      const rng = makeRng(seed);
      for (let r = 0; r < RUNS; r++) {
        for (let k = 0; k < n; k++) drawnAvail[r * n + k] = rng.uniform() < P[idx[k]].pAvail ? 1 : 0;
        drawPlayers(w, rng, idx, pts);
        for (let k = 0; k < n; k++) drawnPts[r * n + k] = pts[idx[k]];
        for (let s2 = 0; s2 < 2; s2++) {
          let x = sides[s2]!.fixed;
          for (const e of sides[s2]!.extra) x += e.mean + e.sd * rng.normal();
          drawnExtra[r * 2 + s2] = x;
        }
      }
    }

    /** Win chance and mean points of each candidate lineup for `me`, against the other side's lineup as set. */
    const evaluate = (me: 0 | 1, lineups: Lineup[]) => {
      const wins = new Float64Array(lineups.length), sums = new Float64Array(lineups.length);
      const mine = sides[me]!, theirs = sides[1 - me]!;
      for (let r = 0; r < RUNS; r++) {
        for (let k = 0; k < n; k++) { avail[idx[k]] = drawnAvail[r * n + k]; pts[idx[k]] = drawnPts[r * n + k]; }
        const extraMine = drawnExtra[r * 2 + me], extraTheirs = drawnExtra[r * 2 + 1 - me];
        const opp = score(theirs, theirs.lineup, true) + extraTheirs;
        for (let l = 0; l < lineups.length; l++) {
          const v = score(mine, lineups[l], false);
          sums[l] += v;
          const d = v + extraMine - opp;
          wins[l] += d > 0 ? 1 : d === 0 ? 0.5 : 0;
        }
      }
      return lineups.map((_, l) => ({ win: wins[l] / RUNS, mean: sums[l] / RUNS }));
    };

    for (const me of [0, 1] as const) {
      const side = sides[me]!;
      const first = movesFor(side.lineup, side.bench);
      if (!side.lineup.some((x) => x.i >= 0) && !first.length) continue;
      const res = evaluate(me, [side.lineup, ...first.map((m) => m.lineup)]);
      const base = res[0];
      const asMove = (m: { inI: number; outI: number }, r: { win: number; mean: number }, ref: { win: number; mean: number }): LineupMove =>
        ({ in: who(m.inI), out: m.outI >= 0 ? who(m.outI) : null, win: r3(r.win - ref.win), pts: r1(r.mean - ref.mean) });
      // Best version of each (in, out) pair (direct or through FLEX).
      const pairs = new Map<string, LineupMove>();
      first.forEach((m, k) => {
        const mv = asMove(m, res[k + 1], base);
        const key = `${m.inI}:${m.outI}`;
        if (!pairs.has(key) || pairs.get(key)!.win < mv.win) pairs.set(key, mv);
      });
      const options = [...pairs.values()].sort((x, y) => y.win - x.win || y.pts - x.pts).slice(0, 5);

      // Greedy: take the best swap, re-measure, repeat (at most three changes).
      const moves: LineupMove[] = [];
      let lu = side.lineup, cur = base;
      let cand = first, candRes = res.slice(1);
      const brought = new Set<number>(); // never bench a player an earlier move just started
      for (let round = 0; round < 3 && cand.length; round++) {
        let bestK = -1;
        candRes.forEach((r, k) => { if (r.win - cur.win >= MIN_GAIN && (bestK < 0 || r.win > candRes[bestK].win)) bestK = k; });
        if (bestK < 0) break;
        moves.push(asMove(cand[bestK], candRes[bestK], cur));
        brought.add(cand[bestK].inI);
        lu = cand[bestK].lineup; cur = candRes[bestK];
        if (round === 2) break;
        cand = movesFor(lu, side.bench).filter((m) => !brought.has(m.outI));
        const r = evaluate(me, [lu, ...cand.map((m) => m.lineup)]);
        cur = r[0]; candRes = r.slice(1);
      }
      out.push({
        teamId: side.teamId, oppId: sides[1 - me]!.teamId, matchupId: mt.matchupId, sp: plan.sp,
        win: r3(base.win), moves, best: r3(cur.win), options, locked: side.t.locked.length,
      });
    }
  }
  return out;
}

