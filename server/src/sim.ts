// Monte Carlo simulation of the rest of the playoffs, consolation ladder and Toilet Bowl,
// built on the player-level engine (correlated, skewed player scores; availability; lineup choices).
import type { PairingOdds, SimResult, Team, TeamOdds } from './types.js';
import { compileWeek, makeRng, sampleWeek, type WeekPlan } from './engine.js';

export interface SimPlan {
  teams: Team[];
  periods: { qf: number; sf: number; final: number };
  currentPeriod: number;
  /** Scoring periods in each matchup period, e.g. {16: [16, 17]}. */
  mpWeeks: Record<number, number[]>;
  /** Pairings ESPN has posted, by matchup period. */
  posted: Record<number, { bracket: string; a: number; b: number }[]>;
  /** Regular season (weeks 1-13) wins and points for. */
  regular: Record<number, { wins: number; pf: number }>;
  /** Final scores for scoring periods already complete, keyed `${teamId}:${sp}`. */
  fixed: Record<string, number>;
  /** Plans for scoring periods still to be decided. */
  weeks: WeekPlan[];
  runs: number;
  seed: number;
}

export type SimOutput = SimResult & { meanScores: Record<string, number> };

type Round = 'qf' | 'sf' | 'final' | 'third' | 'fifth' | 'ladder1' | 'ladder2' | 'toilet';
const ROUND_LABEL: Record<Round, string> = {
  qf: 'Quarterfinal', sf: 'Semifinal', final: 'Championship', third: '3rd place game',
  fifth: '5th place game', ladder1: 'Consolation ladder', ladder2: 'Consolation ladder', toilet: 'Toilet Bowl',
};

export function simulate(plan: SimPlan): SimOutput {
  const t0 = Date.now();
  const { teams, periods, runs } = plan;
  const rng = makeRng(plan.seed);
  const ids = teams.map((t) => t.id);
  const idx = new Map(ids.map((id, i) => [id, i]));
  const n = ids.length;
  const seedOf = new Map(teams.map((t) => [t.id, t.seed]));
  const bySeed = [...teams].sort((a, b) => a.seed - b.seed).map((t) => t.id);
  const [s1, s2, s3, s4, s5, s6] = bySeed;
  const ladder = bySeed.slice(6);

  const postedPairs = (p: number, prefix: string) => (plan.posted[p] ?? []).filter((m) => m.bracket.startsWith(prefix));
  const ladderWk1 = postedPairs(periods.qf, 'LOSERS')
    .filter((m) => ladder.includes(m.a) && ladder.includes(m.b))
    .map((m) => (seedOf.get(m.a)! < seedOf.get(m.b)! ? [m.a, m.b] : [m.b, m.a]) as [number, number])
    .sort((x, y) => seedOf.get(x[0])! - seedOf.get(y[0])!);
  const ladderWk2Posted = postedPairs(periods.sf, 'LOSERS').filter((m) => ladder.includes(m.a) && ladder.includes(m.b));

  const champ = new Float64Array(n), finalist = new Float64Array(n), toilet = new Float64Array(n), toiletLoss = new Float64Array(n);
  const place = Array.from({ length: n }, () => new Float64Array(6));
  const winNextCount = new Float64Array(n), winNextChamp = new Float64Array(n);
  const tbNext = { win: new Float64Array(n), winLoss: new Float64Array(n), lose: new Float64Array(n), loseLoss: new Float64Array(n) };
  const worst = new Float64Array(n);
  const tbOpp = Array.from({ length: n }, () => new Map<number, { face: number; beat: number }>());
  const finalOpp = Array.from({ length: n }, () => new Map<number, { face: number; beat: number }>());
  const meanAcc = new Map<string, number>();
  type PairAcc = { round: Round; a: number; b: number; count: number; aWins: number; titleIfA: Float64Array; titleIfB: Float64Array; tbIfA: Float64Array; tbIfB: Float64Array };
  const pairs = new Map<string, PairAcc>();

  const compiled = plan.weeks.map(compileWeek);
  const weekScores = new Map<number, Map<number, number>>(compiled.map((w) => [w.sp, new Map()]));
  const meanPeriods = [periods.qf, periods.sf, periods.final].filter((mp) => mp >= plan.currentPeriod);
  // Per-run score table: scoreTab.get(mp)[teamIndex].
  const allMps = [periods.qf, periods.sf, periods.final];
  const scoreTab = new Map(allMps.map((mp) => [mp, new Float64Array(n)]));
  const fixedPart = new Map(allMps.map((mp) => [mp, Float64Array.from(ids, (id) =>
    (plan.mpWeeks[mp] ?? [mp]).reduce((s, sp) => s + (plan.fixed[`${id}:${sp}`] ?? 0), 0))]));
  const liveSps = new Map(allMps.map((mp) => [mp, (plan.mpWeeks[mp] ?? [mp]).filter((sp) => weekScores.has(sp))]));

  for (let r = 0; r < runs; r++) {
    for (const w of compiled) sampleWeek(w, rng, weekScores.get(w.sp)!);
    for (const mp of allMps) {
      const tab = scoreTab.get(mp)!, fx = fixedPart.get(mp)!, sps = liveSps.get(mp)!;
      for (let i = 0; i < n; i++) {
        let s = fx[i];
        for (const sp of sps) s += weekScores.get(sp)!.get(ids[i]) ?? 0;
        tab[i] = s;
      }
    }
    const score = (id: number, mp: number) => scoreTab.get(mp)![idx.get(id)!];
    const games: { round: Round; p: number; a: number; b: number; aWon: boolean }[] = [];
    const play = (round: Round, p: number, a: number, b: number) => {
      const sa = score(a, p), sb = score(b, p);
      const aWon = sa > sb || (sa === sb && seedOf.get(a)! < seedOf.get(b)!);
      games.push({ round, p, a, b, aWon });
      return aWon ? [a, b] : [b, a];
    };

    // Winners bracket: fixed, no reseeding. Ties go to the higher seed (the league sets no playoff tiebreaker).
    const [wA, lA] = play('qf', periods.qf, s3, s6);
    const [wB, lB] = play('qf', periods.qf, s4, s5);
    const [w1, l1] = play('sf', periods.sf, s1, wB);
    const [w2, l2] = play('sf', periods.sf, s2, wA);
    const [c, ru] = play('final', periods.final, w1, w2);
    const [p3, p4] = play('third', periods.final, l1, l2);
    const [p5, p6] = play('fifth', periods.sf, lA, lB);

    // Consolation ladder (fixed: winners move up, losers move down), then the Toilet Bowl.
    // Record and points for count Weeks 1-15.
    const rec = new Map(ladder.map((id) => [id, { w: plan.regular[id]?.wins ?? 0, pf: plan.regular[id]?.pf ?? 0 }]));
    const ladderGame = (round: Round, p: number, a: number, b: number) => {
      const [w, l] = play(round, p, a, b);
      rec.get(w)!.w += 1;
      rec.get(a)!.pf += score(a, p);
      rec.get(b)!.pf += score(b, p);
      return [w, l];
    };
    const r1 = ladderWk1.map(([a, b]) => ladderGame('ladder1', periods.qf, a, b));
    if (ladderWk2Posted.length) {
      for (const m of ladderWk2Posted) ladderGame('ladder2', periods.sf, m.a, m.b);
    } else if (r1.length === 3) {
      const [[wa, la], [wb, lb], [wc, lc]] = r1;
      ladderGame('ladder2', periods.sf, wa, wb);
      ladderGame('ladder2', periods.sf, la, wc);
      ladderGame('ladder2', periods.sf, lb, lc);
    }
    const worstFirst = (a: number, b: number) => rec.get(a)!.w - rec.get(b)!.w || rec.get(a)!.pf - rec.get(b)!.pf;
    const [tbA, tbB] = [...ladder].sort(worstFirst);
    const [, tbLoser] = play('toilet', periods.final, tbA, tbB);

    // Tally.
    const ci = idx.get(c)!;
    champ[ci]++;
    finalist[ci]++;
    finalist[idx.get(ru)!]++;
    [c, ru, p3, p4, p5, p6].forEach((id, k) => place[idx.get(id)!][k]++);
    toilet[idx.get(tbA)!]++;
    toilet[idx.get(tbB)!]++;
    toiletLoss[idx.get(tbLoser)!]++;
    worst[idx.get(tbA)!]++;
    for (const [me, other] of [[tbA, tbB], [tbB, tbA]]) {
      const o = tbOpp[idx.get(me)!].get(other) ?? { face: 0, beat: 0 };
      o.face++;
      if (tbLoser !== me) o.beat++;
      tbOpp[idx.get(me)!].set(other, o);
    }
    const cOpp = finalOpp[ci].get(ru) ?? { face: 0, beat: 0 };
    cOpp.face++; cOpp.beat++;
    finalOpp[ci].set(ru, cOpp);
    const rOpp = finalOpp[idx.get(ru)!].get(c) ?? { face: 0, beat: 0 };
    rOpp.face++;
    finalOpp[idx.get(ru)!].set(c, rOpp);

    const seenNext = new Set<number>();
    const seenLadder = new Set<number>();
    for (const g of games) {
      // "Win next": the first winners-bracket game each team plays from the current week on.
      for (const [id, won] of [[g.a, g.aWon], [g.b, !g.aWon]] as [number, boolean][]) {
        const isLadder = g.round === 'ladder1' || g.round === 'ladder2' || g.round === 'toilet';
        if (isLadder && g.p >= plan.currentPeriod && !seenLadder.has(id)) {
          seenLadder.add(id);
          const ti = idx.get(id)!;
          if (won) { tbNext.win[ti]++; if (tbLoser === id) tbNext.winLoss[ti]++; }
          else { tbNext.lose[ti]++; if (tbLoser === id) tbNext.loseLoss[ti]++; }
        }
        const isWinners = g.round === 'qf' || g.round === 'sf' || g.round === 'final';
        if (!isWinners || g.p < plan.currentPeriod || seenNext.has(id)) continue;
        seenNext.add(id);
        if (won) {
          winNextCount[idx.get(id)!]++;
          if (id === c) winNextChamp[idx.get(id)!]++;
        }
      }
      const a = Math.min(g.a, g.b);
      const key = `${g.round}:${a}:${Math.max(g.a, g.b)}`;
      let acc = pairs.get(key);
      if (!acc) {
        acc = { round: g.round, a, b: Math.max(g.a, g.b), count: 0, aWins: 0, titleIfA: new Float64Array(n), titleIfB: new Float64Array(n), tbIfA: new Float64Array(n), tbIfB: new Float64Array(n) };
        pairs.set(key, acc);
      }
      const aWon = g.a === a ? g.aWon : !g.aWon;
      acc.count++;
      if (aWon) { acc.aWins++; acc.titleIfA[ci]++; acc.tbIfA[idx.get(tbLoser)!]++; }
      else { acc.titleIfB[ci]++; acc.tbIfB[idx.get(tbLoser)!]++; }
    }
    for (const id of ids) for (const mp of meanPeriods) {
      const k = `${id}:${mp}`;
      meanAcc.set(k, (meanAcc.get(k) ?? 0) + score(id, mp));
    }
  }

  const tvd = (x: Float64Array, nx: number, y: Float64Array, ny: number) => {
    if (!nx || !ny) return 0;
    let s = 0;
    for (let i = 0; i < n; i++) s += Math.abs(x[i] / nx - y[i] / ny);
    return (s / 2) * 100;
  };

  const pairings: PairingOdds[] = [...pairs.values()]
    .filter((p) => p.count / runs >= 0.001)
    .map((p) => {
      const bWins = p.count - p.aWins;
      const isToilet = p.round.startsWith('ladder') || p.round === 'toilet';
      const lev = isToilet ? tvd(p.tbIfA, p.aWins, p.tbIfB, bWins) : tvd(p.titleIfA, p.aWins, p.titleIfB, bWins);
      return {
        round: p.round, roundLabel: ROUND_LABEL[p.round], aId: p.a, bId: p.b,
        chance: p.count / runs, aWin: p.aWins / p.count,
        leverage: p.aWins && bWins ? Math.round(lev) : null,
      };
    })
    .sort((x, y) => y.chance - x.chance);

  const odds: TeamOdds[] = ids.map((id, i) => {
    const playoff = bySeed.indexOf(id) < 6;
    return {
      teamId: id,
      title: champ[i] / runs,
      makeFinal: finalist[i] / runs,
      winNext: playoff && winNextCount[i] ? winNextChamp[i] / winNextCount[i] : null,
      inFinal: playoff && finalist[i] ? champ[i] / finalist[i] : null,
      place: Array.from(place[i], (v) => v / runs),
      toiletBowl: toilet[i] / runs,
      toiletLoser: toiletLoss[i] / runs,
      toiletIfWinNext: tbNext.win[i] ? tbNext.winLoss[i] / tbNext.win[i] : null,
      toiletIfLoseNext: tbNext.lose[i] ? tbNext.loseLoss[i] / tbNext.lose[i] : null,
      toiletIfIn: toilet[i] ? toiletLoss[i] / toilet[i] : null,
      worstRecord: worst[i] / runs,
      toiletOpponents: [...tbOpp[i].entries()]
        .map(([opp, v]) => ({ teamId: opp, face: v.face / toilet[i], beat: v.beat / v.face }))
        .sort((a, b) => b.face - a.face),
      finalOpponents: [...finalOpp[i].entries()]
        .map(([opp, v]) => ({ teamId: opp, face: v.face / finalist[i], beat: v.beat / v.face }))
        .sort((a, b) => b.face - a.face),
    };
  });

  const meanScores: Record<string, number> = {};
  for (const [k, v] of meanAcc) meanScores[k] = Math.round((v / runs) * 100) / 100;
  return { runs, ms: Date.now() - t0, teams: odds, pairings, meanScores };
}
