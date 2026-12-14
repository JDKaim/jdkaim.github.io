// Monte Carlo simulation of the rest of the playoffs, consolation ladder and Toilet Bowl,
// built on the player-level engine (correlated, skewed player scores; availability; lineup choices).
import type { PairingOdds, PlayerImpact, Rooting, RootingEntry, SimResult, Team, TeamOdds } from './types.js';
import { compileWeek, isFillIn, makeRng, sampleWeek, type WeekPlan } from './engine.js';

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

export type SimOutput = SimResult & {
  meanScores: Record<string, number>;
  /** One packed word per run for the what-if page: bits 0-11 = team i won this week, 12-23 = won next week, 24-27 = champion, 28-31 = Toilet Bowl loser. */
  scenario: { ids: number[]; period: number; runs: Uint32Array; toilet: Uint8Array } | null;
  /** Each team's total for the current matchup period in the first `runs` runs (tenths of a point, team-major per run), for the spreads page. */
  spreads: { ids: number[]; period: number; runs: number; scores: Int16Array; slots: FutureSlot[]; slotTeams: Uint8Array; slotScores: Int16Array } | null;
};

/** A game in a later matchup period whose teams depend on earlier results (the semifinal against "winner of 4 v 5"). */
export interface FutureSlot { key: string; round: string; label: string; period: number }
const clip16 = (x: number) => Math.max(-32000, Math.min(32000, Math.round(x * 10)));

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
  // Run-wide availability draws, one per real player, shared by every week.
  const gIndex = new Map<number, number>();
  plan.weeks.forEach((wk, k) => wk.players.forEach((p, i) => {
    if (isFillIn(p.id)) return;
    if (!gIndex.has(p.id)) gIndex.set(p.id, gIndex.size);
    compiled[k].gidx[i] = gIndex.get(p.id)!;
  }));
  const availU = new Float64Array(gIndex.size);
  const weekScores = new Map<number, Map<number, number>>(compiled.map((w) => [w.sp, new Map()]));
  const meanPeriods = [periods.qf, periods.sf, periods.final].filter((mp) => mp >= plan.currentPeriod);
  // Per-run score table: scoreTab.get(mp)[teamIndex].
  const allMps = [periods.qf, periods.sf, periods.final];
  const scoreTab = new Map(allMps.map((mp) => [mp, new Float64Array(n)]));
  const fixedPart = new Map(allMps.map((mp) => [mp, Float64Array.from(ids, (id) =>
    (plan.mpWeeks[mp] ?? [mp]).reduce((s, sp) => s + (plan.fixed[`${id}:${sp}`] ?? 0), 0))]));
  const liveSps = new Map(allMps.map((mp) => [mp, (plan.mpWeeks[mp] ?? [mp]).filter((sp) => weekScores.has(sp))]));

  // Rooting guide: for the week in progress, how each started player's result moves every team's odds.
  const cur = compiled[0] && plan.weeks[0].sp <= (plan.mpWeeks[plan.currentPeriod] ?? [plan.currentPeriod]).at(-1)! ? compiled[0] : null;
  const curPlan = cur ? plan.weeks[0] : null;
  const chosen = cur ? new Float64Array(cur.n) : undefined;
  const np = cur?.n ?? 0;
  const boomN = new Float64Array(np), bustN = new Float64Array(np);
  const titleBoom = new Float64Array(np * n), titleBust = new Float64Array(np * n);
  const tbBoom = new Float64Array(np * n), tbBust = new Float64Array(np * n);
  // Wins in this week's matchups, split the same way (for the NFL game pages).
  const winBoom = new Float64Array(np * n), winBust = new Float64Array(np * n);
  const wonNow = new Uint8Array(n), playsNow = new Uint8Array(n);
  const oppNow = new Int16Array(n).fill(-1); // this week's opponent, by team index
  // Joint per-run scores for this matchup period (a subsample; runs are independent), so spreads, totals and parlays
  // that mix games keep the correlations between them (shared NFL games, lineups).
  const spreadRuns = Math.min(runs, 4000);
  const spreadTab = allMps.includes(plan.currentPeriod) ? new Int16Array(spreadRuns * n) : null;
  let slots: FutureSlot[] | null = null, slotTeams: Uint8Array | null = null, slotScores: Int16Array | null = null;
  const scenarioOk = n <= 12;
  const scenarioRuns = scenarioOk ? new Uint32Array(runs) : null;
  // The two Toilet Bowl teams per run (low nibble, high nibble), so the what-if page can settle tiebreakers.
  const scenarioToilet = scenarioOk ? new Uint8Array(runs) : null;

  for (let r = 0; r < runs; r++) {
    for (let g = 0; g < availU.length; g++) availU[g] = rng.uniform();
    for (const w of compiled) sampleWeek(w, rng, weekScores.get(w.sp)!, w === cur ? chosen : undefined, availU);
    for (const mp of allMps) {
      const tab = scoreTab.get(mp)!, fx = fixedPart.get(mp)!, sps = liveSps.get(mp)!;
      for (let i = 0; i < n; i++) {
        let s = fx[i];
        for (const sp of sps) s += weekScores.get(sp)!.get(ids[i]) ?? 0;
        tab[i] = s;
      }
    }
    if (spreadTab && r < spreadRuns) {
      const tab = scoreTab.get(plan.currentPeriod)!;
      for (let i = 0; i < n; i++) spreadTab[r * n + i] = clip16(tab[i]);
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

    // Later games, in the order they were played (the same every run): who met and what each scored.
    if (spreadTab && r < spreadRuns) {
      const fut = games.filter((g) => g.p > plan.currentPeriod);
      if (!slots) {
        const seen: Record<string, number> = {};
        slots = fut.map((g) => {
          const k = (seen[g.round] = (seen[g.round] ?? 0) + 1);
          return { key: `${g.round}-${k}`, round: g.round, label: ROUND_LABEL[g.round], period: g.p };
        });
        slotTeams = new Uint8Array(spreadRuns * slots.length);
        slotScores = new Int16Array(spreadRuns * slots.length * 2);
      }
      fut.forEach((g, k) => {
        if (k >= slots!.length) return;
        const o = r * slots!.length + k;
        slotTeams![o] = (idx.get(g.a)! & 15) | ((idx.get(g.b)! & 15) << 4);
        slotScores![o * 2] = clip16(score(g.a, g.p));
        slotScores![o * 2 + 1] = clip16(score(g.b, g.p));
      });
    }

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

    if (cur && chosen) {
      const ti = idx.get(tbLoser)!;
      wonNow.fill(0);
      for (const g of games) if (g.p === plan.currentPeriod) {
        wonNow[idx.get(g.aWon ? g.a : g.b)!] = 1;
        playsNow[idx.get(g.a)!] = playsNow[idx.get(g.b)!] = 1;
        oppNow[idx.get(g.a)!] = idx.get(g.b)!;
        oppNow[idx.get(g.b)!] = idx.get(g.a)!;
      }
      for (let i = 0; i < np; i++) {
        const v = chosen[i];
        if (v !== v) continue;
        const boom = v > cur.base[i] + cur.rest[i];
        if (boom) { boomN[i]++; titleBoom[i * n + ci]++; tbBoom[i * n + ti]++; }
        else { bustN[i]++; titleBust[i * n + ci]++; tbBust[i * n + ti]++; }
        const W = boom ? winBoom : winBust;
        for (let t = 0; t < n; t++) if (wonNow[t]) W[i * n + t]++;
      }
    }
    if (scenarioRuns) {
      let word = ((ci & 15) << 24) | ((idx.get(tbLoser)! & 15) << 28);
      for (const g of games) {
        const shift = g.p === plan.currentPeriod ? 0 : g.p === plan.currentPeriod + 1 ? 12 : -1;
        if (shift < 0) continue;
        word |= 1 << (shift + idx.get(g.aWon ? g.a : g.b)!);
      }
      scenarioRuns[r] = word >>> 0;
      scenarioToilet![r] = (idx.get(tbA)! & 15) | ((idx.get(tbB)! & 15) << 4);
    }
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

  let rooting: Record<number, Rooting> | undefined;
  let players: PlayerImpact[] | undefined;
  if (cur && curPlan) {
    rooting = {};
    for (let t = 0; t < n; t++) {
      const playoff = bySeed.indexOf(ids[t]) < 6;
      const entries: RootingEntry[] = [];
      for (let i = 0; i < np; i++) {
        if (boomN[i] < runs * 0.05 || bustN[i] < runs * 0.05) continue;
        const [B, U] = playoff ? [titleBoom, titleBust] : [tbBoom, tbBust];
        // For the Toilet Bowl, a good player result is one that lowers the team's chance of losing it.
        const raw = B[i * n + t] / boomN[i] - U[i * n + t] / bustN[i];
        // Weighted by how often he's actually in the lineup (a backup who rarely plays matters less).
        const impact = (playoff ? raw : -raw) * ((boomN[i] + bustN[i]) / runs);
        if (Math.abs(impact) < 0.005) continue;
        const p = curPlan.players[i];
        if (isFillIn(p.id)) continue; // free-agent fill-in (real D/STs have negative ids too)
        entries.push({ playerId: p.id, name: p.name ?? '', pos: p.pos, nfl: p.nfl ?? '', fantasyTeamId: p.team ?? 0, impact: Math.round(impact * 1000) / 1000 });
      }
      if (playoff && champ[t] === 0) continue;
      if (!playoff && toilet[t] === 0) continue;
      rooting[ids[t]] = {
        kind: playoff ? 'title' : 'toilet',
        rootFor: entries.filter((e) => e.impact > 0).sort((a, b) => b.impact - a.impact).slice(0, 6),
        rootAgainst: entries.filter((e) => e.impact < 0).sort((a, b) => a.impact - b.impact).slice(0, 6),
      };
    }

    // For the NFL game pages: every player in a lineup this week, and how his result moves each team's chance
    // of winning this week's matchup and its season odds (title, or escaping the Toilet Bowl). Same measure as
    // the rooting guide: beating vs missing his projection, weighted by how often he's in the lineup.
    players = [];
    const r3 = (x: number) => Math.round(x * 1000) / 1000;
    for (let i = 0; i < np; i++) {
      const p = curPlan.players[i];
      if (isFillIn(p.id)) continue;
      const share = (boomN[i] + bustN[i]) / runs;
      if (share < 0.05) continue;
      const effects: PlayerImpact['effects'] = [];
      const own = idx.get(p.team ?? -1) ?? -1;
      for (let t = 0; t < n; t++) {
        const playoff = bySeed.indexOf(ids[t]) < 6;
        let win: number | null = null, odds = 0;
        if (boomN[i] >= runs * 0.02 && bustN[i] >= runs * 0.02) {
          if (playsNow[t]) win = (winBoom[i * n + t] / boomN[i] - winBust[i * n + t] / bustN[i]) * share;
          odds = playoff
            ? (titleBoom[i * n + t] / boomN[i] - titleBust[i * n + t] / bustN[i]) * share
            : -(tbBoom[i * n + t] / boomN[i] - tbBust[i * n + t] / bustN[i]) * share;
          // A settled race (already eliminated, or safe) has no odds to move.
          if ((playoff && champ[t] === 0) || (!playoff && toilet[t] === 0)) odds = 0;
        }
        // Each half has ~30,000 runs, so a difference has a standard error of ~0.4 points. His own matchup is
        // shown from 1 point; other teams (moved only through correlated players) need 2, or noise gets through.
        const cut = t === own || (own >= 0 && t === oppNow[own]) ? 0.01 : 0.02;
        if (Math.abs(win ?? 0) < cut && Math.abs(odds) < cut) continue;
        effects.push({ teamId: ids[t], win: win == null ? null : r3(win), odds: r3(odds), kind: playoff ? 'title' : 'toilet' });
      }
      players.push({ playerId: p.id, name: p.name ?? '', pos: p.pos, nfl: p.nfl ?? '', fantasyTeamId: p.team ?? 0, share: r3(share), effects });
    }
  }

  const meanScores: Record<string, number> = {};
  for (const [k, v] of meanAcc) meanScores[k] = Math.round((v / runs) * 100) / 100;
  return { runs, ms: Date.now() - t0, teams: odds, pairings, rooting, players, meanScores, scenario: scenarioRuns ? { ids, period: plan.currentPeriod, runs: scenarioRuns, toilet: scenarioToilet! } : null,
    spreads: spreadTab ? { ids, period: plan.currentPeriod, runs: spreadRuns, scores: spreadTab, slots: slots ?? [], slotTeams: slotTeams ?? new Uint8Array(0), slotScores: slotScores ?? new Int16Array(0) } : null };
}
