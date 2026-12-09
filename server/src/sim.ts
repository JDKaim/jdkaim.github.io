// Monte Carlo simulation of the rest of the playoffs, consolation ladder and Toilet Bowl.
import type { PairingOdds, SimResult, Team, TeamOdds } from './types.js';
import type { Dist } from './model.js';

export interface SimInput {
  teams: Team[];
  /** Score distribution for a team in a matchup period (fixed, sd=0, when already played). */
  dist: (teamId: number, matchupPeriod: number) => Dist;
  /** Pairings ESPN has posted, by matchup period (both sides known). */
  posted: Record<number, { bracket: string; a: number; b: number }[]>;
  /** Regular season (weeks 1-13) wins and points for, before any playoff-era games. */
  regular: Record<number, { wins: number; pf: number }>;
  periods: { qf: number; sf: number; final: number };
  currentPeriod: number;
  runs?: number;
}

type Round = 'qf' | 'sf' | 'final' | 'third' | 'fifth' | 'ladder1' | 'ladder2' | 'toilet';
const ROUND_LABEL: Record<Round, string> = {
  qf: 'Quarterfinal', sf: 'Semifinal', final: 'Championship', third: '3rd place game',
  fifth: '5th place game', ladder1: 'Consolation ladder', ladder2: 'Consolation ladder', toilet: 'Toilet Bowl',
};

function gaussian(): number {
  let u = 0;
  while (u === 0) u = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
}

export function simulate(input: SimInput): SimResult {
  const t0 = Date.now();
  const runs = input.runs ?? 40000;
  const { teams, periods } = input;
  const ids = teams.map((t) => t.id);
  const idx = new Map(ids.map((id, i) => [id, i]));
  const n = ids.length;
  const seedOf = new Map(teams.map((t) => [t.id, t.seed]));
  const bySeed = [...teams].sort((a, b) => a.seed - b.seed).map((t) => t.id);
  const [s1, s2, s3, s4, s5, s6] = bySeed;
  const ladder = bySeed.slice(6);

  // Precompute distributions.
  const allPeriods = [periods.qf, periods.sf, periods.final];
  const D = new Map<string, Dist>();
  for (const id of ids) for (const p of allPeriods) D.set(`${id}:${p}`, input.dist(id, p));

  const postedPairs = (p: number, bracketPrefix: string) =>
    (input.posted[p] ?? []).filter((m) => m.bracket.startsWith(bracketPrefix));
  const postedLadder2 = postedPairs(periods.sf, 'LOSERS');

  // Accumulators.
  const champ = new Float64Array(n);
  const finalist = new Float64Array(n);
  const place = Array.from({ length: n }, () => new Float64Array(6));
  const toilet = new Float64Array(n);
  const toiletLoss = new Float64Array(n);
  const winNextCount = new Float64Array(n);
  const winNextChamp = new Float64Array(n);
  const finalOpp = Array.from({ length: n }, () => new Map<number, { face: number; beat: number }>());
  type PairAcc = { round: Round; a: number; b: number; count: number; aWins: number; titleIfA: Float64Array; titleIfB: Float64Array; tbIfA: Float64Array; tbIfB: Float64Array };
  const pairs = new Map<string, PairAcc>();

  for (let r = 0; r < runs; r++) {
    const scores = new Map<string, number>();
    const score = (id: number, p: number) => {
      const k = `${id}:${p}`;
      let v = scores.get(k);
      if (v === undefined) {
        const d = D.get(k)!;
        v = d.mu + (d.sd > 0 ? d.sd * gaussian() : 0);
        scores.set(k, v);
      }
      return v;
    };
    const games: { round: Round; p: number; a: number; b: number; aWon: boolean }[] = [];
    const play = (round: Round, p: number, a: number, b: number) => {
      const sa = score(a, p);
      const sb = score(b, p);
      const aWon = sa > sb || (sa === sb && seedOf.get(a)! < seedOf.get(b)!);
      games.push({ round, p, a, b, aWon });
      return aWon ? [a, b] : [b, a];
    };

    // Winners bracket (fixed, no reseeding).
    const [wA, lA] = play('qf', periods.qf, s3, s6);
    const [wB, lB] = play('qf', periods.qf, s4, s5);
    const [w1, l1] = play('sf', periods.sf, s1, wB);
    const [w2, l2] = play('sf', periods.sf, s2, wA);
    const [c, ru] = play('final', periods.final, w1, w2);
    const [p3, p4] = play('third', periods.final, l1, l2);
    const [p5, p6] = play('fifth', periods.sf, lA, lB);

    // Consolation ladder: week 1 as posted, week 2 as posted or estimated, then Toilet Bowl.
    const rec = new Map(ladder.map((id) => [id, { w: input.regular[id]?.wins ?? 0, pf: input.regular[id]?.pf ?? 0 }]));
    const ladderGame = (round: Round, p: number, a: number, b: number) => {
      const [w, l] = play(round, p, a, b);
      rec.get(w)!.w += 1;
      rec.get(a)!.pf += score(a, p);
      rec.get(b)!.pf += score(b, p);
      return [w, l];
    };
    const l1Pairs = postedPairs(periods.qf, 'LOSERS');
    for (const m of l1Pairs) if (rec.has(m.a) && rec.has(m.b)) ladderGame('ladder1', periods.qf, m.a, m.b);
    const worstFirst = (a: number, b: number) => rec.get(a)!.w - rec.get(b)!.w || rec.get(a)!.pf - rec.get(b)!.pf;
    if (postedLadder2.length) {
      for (const m of postedLadder2) if (rec.has(m.a) && rec.has(m.b)) ladderGame('ladder2', periods.sf, m.a, m.b);
    } else {
      const order = [...ladder].sort(worstFirst);
      for (let i = 0; i + 1 < order.length; i += 2) ladderGame('ladder2', periods.sf, order[i], order[i + 1]);
    }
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
    const cOpp = finalOpp[ci].get(ru) ?? { face: 0, beat: 0 };
    cOpp.face++; cOpp.beat++;
    finalOpp[ci].set(ru, cOpp);
    const rOpp = finalOpp[idx.get(ru)!].get(c) ?? { face: 0, beat: 0 };
    rOpp.face++;
    finalOpp[idx.get(ru)!].set(c, rOpp);

    const seenNext = new Set<number>();
    for (const g of games) {
      // "Win next": the first winners-bracket game each team plays from the current week on.
      for (const [id, won] of [[g.a, g.aWon], [g.b, !g.aWon]] as [number, boolean][]) {
        const isWinners = g.round === 'qf' || g.round === 'sf' || g.round === 'final';
        if (!isWinners || g.p < input.currentPeriod || seenNext.has(id)) continue;
        seenNext.add(id);
        if (won) {
          winNextCount[idx.get(id)!]++;
          if (id === c) winNextChamp[idx.get(id)!]++;
        }
      }
      const key = `${g.round}:${Math.min(g.a, g.b)}:${Math.max(g.a, g.b)}`;
      let acc = pairs.get(key);
      const a = Math.min(g.a, g.b);
      if (!acc) {
        acc = { round: g.round, a, b: Math.max(g.a, g.b), count: 0, aWins: 0, titleIfA: new Float64Array(n), titleIfB: new Float64Array(n), tbIfA: new Float64Array(n), tbIfB: new Float64Array(n) };
        pairs.set(key, acc);
      }
      const aWon = g.a === a ? g.aWon : !g.aWon;
      acc.count++;
      if (aWon) { acc.aWins++; acc.titleIfA[ci]++; acc.tbIfA[idx.get(tbLoser)!]++; }
      else { acc.titleIfB[ci]++; acc.tbIfB[idx.get(tbLoser)!]++; }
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
        round: p.round,
        roundLabel: ROUND_LABEL[p.round],
        aId: p.a,
        bId: p.b,
        chance: p.count / runs,
        aWin: p.aWins / p.count,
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
      finalOpponents: [...finalOpp[i].entries()]
        .map(([opp, v]) => ({ teamId: opp, face: v.face / finalist[i], beat: v.beat / v.face }))
        .sort((a, b) => b.face - a.face),
    };
  });

  return { runs, ms: Date.now() - t0, teams: odds, pairings };
}
