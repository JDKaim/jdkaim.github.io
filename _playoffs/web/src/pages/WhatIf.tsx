import { useEffect, useMemo, useState } from 'preact/hooks';
import { Section, TeamLogo } from '../components';
import { dataUrl, pct, shortName, teamMap, useFollow, weekLabel, type LeagueState, type Team } from '../lib';

type Scenario = { ids: number[]; period: number; runs: Uint32Array; toilet: Uint8Array | null };

function useScenario(updatedAt: number) {
  const [sc, setSc] = useState<Scenario | null>(null);
  useEffect(() => {
    fetch(dataUrl('scenarios.json', updatedAt))
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d?.data) return;
        const decode = (b64: string) => {
          const bin = atob(b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          return bytes;
        };
        setSc({ ids: d.ids, period: d.period, runs: new Uint32Array(decode(d.data).buffer), toilet: d.toilet ? decode(d.toilet) : null });
      })
      .catch(() => {});
  }, [updatedAt]);
  return sc;
}

type Side = { team: number } | { from: string; take: 'W' | 'L' };
type Game = { key: string; label: string; period: number; a: Side; b: Side; final?: boolean; result?: number };
type SidePick = 'a' | 'b';
/** A pick is a slot, plus the team that was in it when picked (if known), so changing an earlier pick can't silently move it to someone else. */
type Pick = { side: SidePick; team?: number };
type Picks = Record<string, Pick | undefined>;

const QF = 14, SF = 15, FINAL = 16;

/** The postseason as slots: later games are fed by the winners and losers of earlier ones. */
function buildGames(s: LeagueState) {
  const bySeed = [...s.teams].sort((a, b) => a.seed - b.seed).map((t) => t.id);
  const seedOf = new Map(s.teams.map((t) => [t.id, t.seed]));
  const [s1, s2, s3, s4, s5, s6] = bySeed;
  const ladder = bySeed.slice(6);
  const posted = (mp: number, x: number, y: number) =>
    s.matchups.find((m) => m.matchupPeriod === mp && ((m.homeId === x && m.awayId === y) || (m.homeId === y && m.awayId === x)));
  // Week 14 ladder pairs as ESPN posted them, top rung first; fall back to 7v8, 9v10, 11v12.
  let rungs = s.matchups
    .filter((m) => m.matchupPeriod === QF && m.awayId != null && seedOf.get(m.homeId)! > 6 && seedOf.get(m.awayId)! > 6)
    .map((m) => [m.homeId, m.awayId!].sort((x, y) => seedOf.get(x)! - seedOf.get(y)!))
    .sort((x, y) => seedOf.get(x[0])! - seedOf.get(y[0])!);
  if (rungs.length !== 3) rungs = [[ladder[0], ladder[1]], [ladder[2], ladder[3]], [ladder[4], ladder[5]]];
  const T = (team: number): Side => ({ team });
  const W = (from: string): Side => ({ from, take: 'W' });
  const L = (from: string): Side => ({ from, take: 'L' });
  const bracket: Game[] = [
    { key: 'qf1', label: 'Quarterfinal', period: QF, a: T(s4), b: T(s5) },
    { key: 'qf2', label: 'Quarterfinal', period: QF, a: T(s3), b: T(s6) },
    { key: 'sf1', label: 'Semifinal', period: SF, a: T(s1), b: W('qf1') },
    { key: 'sf2', label: 'Semifinal', period: SF, a: T(s2), b: W('qf2') },
    { key: 'final', label: 'Championship', period: FINAL, a: W('sf1'), b: W('sf2'), final: true },
  ];
  const lad: Game[] = [
    { key: 'l1a', label: 'Top rung', period: QF, a: T(rungs[0][0]), b: T(rungs[0][1]) },
    { key: 'l1b', label: 'Middle rung', period: QF, a: T(rungs[1][0]), b: T(rungs[1][1]) },
    { key: 'l1c', label: 'Bottom rung', period: QF, a: T(rungs[2][0]), b: T(rungs[2][1]) },
    { key: 'l2a', label: 'Top rung', period: SF, a: W('l1a'), b: W('l1b') },
    { key: 'l2b', label: 'Middle rung', period: SF, a: L('l1a'), b: W('l1c') },
    { key: 'l2c', label: 'Bottom rung', period: SF, a: L('l1b'), b: L('l1c') },
  ];
  const all = [...bracket, ...lad];
  const byKey = new Map(all.map((g) => [g.key, g]));
  // Games already decided keep ESPN's result.
  const staticTeam = (side: Side): number | undefined => {
    if ('team' in side) return side.team;
    const g = byKey.get(side.from)!;
    if (g.result == null) return undefined;
    const a = staticTeam(g.a), b = staticTeam(g.b);
    return side.take === 'W' ? g.result : g.result === a ? b : a;
  };
  // (A game in the current week only counts once ESPN posts its winner, which also marks it final.)
  for (const g of all) {
    if (g.period > s.currentMatchupPeriod) continue;
    const a = staticTeam(g.a), b = staticTeam(g.b);
    if (a == null || b == null) continue;
    const m = posted(g.period, a, b);
    if (m?.status === 'final' && m.winnerId != null) g.result = m.winnerId;
  }
  return { bracket, lad, byKey, ladderTeams: ladder };
}

export function WhatIf({ s }: { s: LeagueState }) {
  const teams = teamMap(s);
  const you = useFollow();
  const sc = useScenario(s.updatedAt);
  const cur = s.currentMatchupPeriod;
  const [picks, setPicksRaw] = useState<Picks>({});
  const [tbPick, setTbPick] = useState<number | undefined>();
  const [tbIn, setTbIn] = useState<number[]>([]);
  const { bracket, lad, byKey, ladderTeams } = useMemo(() => buildGames(s), [s]);

  const pickable = (g: Game) => g.result == null && (g.final ? cur <= FINAL : g.period === cur || g.period === cur + 1);

  /** Team in a slot given a set of picks, if it's settled. */
  const knownWith = (pk: Picks, side: Side): number | undefined => {
    if ('team' in side) return side.team;
    const g = byKey.get(side.from)!;
    const a = knownWith(pk, g.a), b = knownWith(pk, g.b);
    let w = g.result;
    if (w == null) { const p = pk[g.key]; w = p ? knownWith(pk, g[p.side]) : undefined; }
    if (w == null) return undefined;
    return side.take === 'W' ? w : w === a ? b : a;
  };
  const known = (side: Side) => knownWith(picks, side);
  // Games are listed in round order, so one pass drops every later pick whose team is no longer in that slot.
  const setPicks = (next: Picks) => {
    const out: Picks = {};
    for (const g of [...bracket, ...lad]) {
      const p = next[g.key];
      if (!p) continue;
      if (p.team != null && knownWith(out, g[p.side]) !== p.team) continue;
      out[g.key] = p;
    }
    setPicksRaw(out);
  };

  const result = useMemo(() => {
    if (!sc) return null;
    const pos = new Map(sc.ids.map((id, i) => [id, i]));
    const active = [...bracket, ...lad].filter((g) => picks[g.key] && pickable(g));
    const tbIdx = tbPick != null ? pos.get(tbPick) : undefined;
    const inIdx = tbIn.map((id) => pos.get(id)!);
    const n0 = sc.ids.length;
    const champ = new Float64Array(n0), tb = new Float64Array(n0);
    const baseChamp = new Float64Array(n0), baseTb = new Float64Array(n0), inTb = new Float64Array(n0);
    let n = 0;
    for (let r = 0; r < sc.runs.length; r++) {
      const w = sc.runs[r];
      const ci = (w >>> 24) & 15, ti = (w >>> 28) & 15;
      baseChamp[ci]++; baseTb[ti]++;
      if (tbIdx != null && ti !== tbIdx) continue;
      if (inIdx.length && sc.toilet) {
        const t = sc.toilet[r], a = t & 15, b = t >> 4;
        if (!inIdx.every((i) => i === a || i === b)) continue;
      }
      // Resolve slots for this simulated postseason.
      const memo = new Map<string, number>();
      const team = (side: Side): number => {
        if ('team' in side) return side.team;
        const g = byKey.get(side.from)!;
        const win = winner(g);
        if (side.take === 'W') return win;
        const a = team(g.a);
        return a === win ? team(g.b) : a;
      };
      const winner = (g: Game): number => {
        const hit = memo.get(g.key);
        if (hit != null) return hit;
        let v: number;
        if (g.result != null) v = g.result;
        else if (g.final) v = sc.ids[ci];
        else {
          const a = team(g.a), b = team(g.b);
          const shift = g.period === sc.period ? 0 : g.period === sc.period + 1 ? 12 : -1;
          v = shift < 0 ? NaN : (w >>> (shift + pos.get(a)!)) & 1 ? a : b;
        }
        memo.set(g.key, v);
        return v;
      };
      let ok = true;
      for (const g of active) if (winner(g) !== team(g[picks[g.key]!.side])) { ok = false; break; }
      if (!ok) continue;
      n++; champ[ci]++; tb[ti]++;
      if (sc.toilet) { const t = sc.toilet[r]; inTb[t & 15]++; inTb[t >> 4]++; }
    }
    const total = sc.runs.length;
    const rows = sc.ids.map((id, i) => ({ id, title: n ? champ[i] / n : 0, titleBase: baseChamp[i] / total, tb: n ? tb[i] / n : 0, tbBase: baseTb[i] / total, inTb: n ? inTb[i] / n : 0 }));
    return { n, total, rows };
  }, [sc, picks, tbPick, tbIn, bracket, lad]);

  const tbBase = result ? new Map(result.rows.map((r) => [r.id, r.tbBase])) : new Map<number, number>();
  const nPicks = Object.entries(picks).filter(([k, v]) => v && pickable(byKey.get(k)!)).length + (tbPick != null ? 1 : 0) + tbIn.length;

  /** Change in percentage points; `bad` colors a rise red (for Toilet Bowl loss odds). */
  const Delta = ({ now, base, bad }: { now: number; base: number; bad?: boolean }) => {
    const d = now - base;
    if (Math.abs(d) < 0.0005) return <span class="muted">–</span>;
    return <span class={(d > 0) !== !!bad ? 'up' : 'down'}>{d > 0 ? '+' : '−'}{(Math.abs(d) * 100).toFixed(1)}</span>;
  };

  const names = (ids: number[]) => ids.map((id) => teams.get(id)?.name ?? '?');
  /** "Winner of" a game whose two teams are known, otherwise everyone who could still land in the slot. */
  const sourceText = (side: Side): { tag: string; who: string } => {
    const g = byKey.get((side as { from: string }).from)!;
    const tag = (side as { take: 'W' | 'L' }).take === 'W' ? 'Winner of' : 'Loser of';
    const a = known(g.a), b = known(g.b);
    if (a != null && b != null) return { tag, who: names([a, b]).join(' / ') };
    const all = names(feeders(side));
    return { tag: tag === 'Winner of' ? 'One of' : 'Loser of', who: all.slice(0, -1).join(', ') + ' or ' + all.at(-1) };
  };
  const feeders = (side: Side): number[] => {
    if ('team' in side) return [side.team];
    const g = byKey.get(side.from)!;
    const out: number[] = [];
    for (const x of [g.a, g.b]) { const t = known(x); if (t != null) out.push(t); else out.push(...feeders(x)); }
    return out;
  };

  const GameCard = ({ g, head }: { g: Game; head?: boolean }) => {
    const can = pickable(g);
    const pick = picks[g.key]?.side;
    const winSide: SidePick | undefined = g.result != null ? (known(g.a) === g.result ? 'a' : 'b') : pick;
    const SideBtn = ({ k }: { k: SidePick }) => {
      const side = g[k];
      const t = known(side);
      const team = t != null ? teams.get(t) : undefined;
      const state = winSide === k ? 'on' : winSide ? 'off' : '';
      return (
        <button class={`wi-team ${state}`} disabled={!can} onClick={() => setPicks({ ...picks, [g.key]: pick === k ? undefined : { side: k, team: t } })}>
          {team ? (
            <>
              <TeamLogo team={team} size={26} />
              <span>{team.seed <= 12 && <span class="wi-seed">{team.seed}</span>}{team.name}</span>
            </>
          ) : (
            <>
              <span class="wi-stack">{feeders(side).slice(0, 2).map((id) => <TeamLogo key={id} team={teams.get(id)} size={18} />)}</span>
              <span class="wi-tbd"><small>{sourceText(side).tag}</small>{sourceText(side).who}</span>
            </>
          )}
        </button>
      );
    };
    return (
      <div class={`card wi-game ${g.final ? 'wi-final' : ''}`}>
        {(head || g.result != null) && <div class="wi-game-head"><span class="eyebrow">{head ? g.label : ''}</span><span class="muted">{g.result != null ? 'Final' : ''}</span></div>}
        <SideBtn k="a" />
        <SideBtn k="b" />
      </div>
    );
  };

  const champId = known({ from: 'final', take: 'W' });

  // Ladder records in this scenario: regular season plus any ladder games your picks settle.
  const rowById = new Map((result?.rows ?? []).map((r) => [r.id, r]));
  // Weeks 1-13 from the schedule (as the simulation counts them), so ESPN's record can't double count ladder games.
  const regular = new Map(ladderTeams.map((id) => [id, { w: 0, l: 0, pf: 0 }]));
  for (const g of s.regularSeason) {
    const h = regular.get(g.homeId), a = regular.get(g.awayId);
    if (h) { h.pf += g.homePoints; if (g.homePoints > g.awayPoints) h.w++; else if (g.homePoints < g.awayPoints) h.l++; else { h.w += 0.5; h.l += 0.5; } }
    if (a) { a.pf += g.awayPoints; if (g.awayPoints > g.homePoints) a.w++; else if (g.awayPoints < g.homePoints) a.l++; else { a.w += 0.5; a.l += 0.5; } }
  }
  const race = ladderTeams.map((id) => {
    const reg = regular.get(id)!;
    let w = reg.w, l = reg.l, open = 0;
    // Every ladder team plays exactly one game in each of Weeks 14 and 15.
    for (const period of [QF, SF]) {
      const g = lad.find((x) => x.period === period && (known(x.a) === id || known(x.b) === id));
      const win = g ? known({ from: g.key, take: 'W' }) : undefined;
      if (win == null) open++; else if (win === id) w++; else l++;
    }
    return { id, w, l, open, pf: reg.pf, tied: false };
  }).sort((x, y) => y.w - x.w || y.pf - x.pf);
  const cut = race.length - 2;
  let tieNote = '';
  if (race.length > 2 && race.every((r) => !r.open)) {
    const edge = race[cut].w;
    const tiedTeams = race.filter((r) => r.w === edge);
    if (tiedTeams.length > 1 && race[cut - 1].w === edge) {
      tiedTeams.forEach((r) => (r.tied = true));
      tieNote = `${tiedTeams.map((r) => teams.get(r.id)?.name).join(', ')} would be tied at ${edge}–${race[cut].l}. Total points for over Weeks 1–15 breaks the tie, and Weeks 14–15 scoring can still flip it, so pick who you think falls short.`;
    }
  }
  const finalGame = bracket[4];
  // Toilet Bowl pair: your two race picks, else the bottom two (or the tied group) once the ladder picks settle it, else everyone still alive.
  const decided = race.length > 2 && race.every((r) => !r.open);
  const settledPair = !decided ? null : tieNote ? race.filter((r) => r.w <= race[cut].w).map((r) => r.id) : race.slice(-2).map((r) => r.id);
  let tbShown = tbIn.length === 2 ? tbIn : settledPair ?? ladderTeams.filter((id) => (tbBase.get(id) ?? 1) > 0);
  // Once ESPN posts the Toilet Bowl result there's nothing left to pick.
  const tbGame = s.matchups.find((m) => m.bracket === 'toilet' && m.winnerId != null && m.awayId != null);
  const tbLoser = tbGame ? (tbGame.winnerId === tbGame.homeId ? tbGame.awayId! : tbGame.homeId) : undefined;
  if (tbGame) tbShown = [tbGame.homeId, tbGame.awayId!];
  // Keep a loser pick visible (and clearable) even if later picks rule it out.
  if (tbPick != null && !tbShown.includes(tbPick)) tbShown = [...tbShown, tbPick];

  return (
    <>
      <div class="page-head">
        <span class="eyebrow">Scenario machine</span>
        <h1>What if…?</h1>
        <p class="lead">Tap the winner of any game and the next round fills in. Odds below come from the same {s.sim.runs.toLocaleString()} simulated postseasons, keeping only the ones where your picks came true.</p>
      </div>

      {result && result.n > 0 && nPicks > 0 && (() => {
        const moves = [...result.rows].filter((r) => r.titleBase > 0).sort((x, y) => (+(y.id === you) - +(x.id === you)) || Math.abs(y.title - y.titleBase) - Math.abs(x.title - x.titleBase)).slice(0, 3);
        return (
          <button class="wi-sticky" onClick={() => document.getElementById('wi-results')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
            <span class="wi-sticky-h">With your {nPicks} pick{nPicks === 1 ? '' : 's'}</span>
            {moves.map((r) => {
              const d = Math.round((r.title - r.titleBase) * 100);
              return <span key={r.id} class={r.id === you ? 'you' : ''}>{shortName(teams.get(r.id))} <b>{r.title === 0 ? 'out' : pct(r.title)}</b>{d !== 0 && <i class={d < 0 ? 'dn' : ''}> {d > 0 ? '▲' : '▼'}{Math.abs(d)}</i>}</span>;
            })}
            <span class="wi-sticky-more">All ›</span>
          </button>
        );
      })()}

      <Section title="Championship bracket" sub="Seeds 1 and 2 have byes. No reseeding: the 1 seed gets the 4/5 winner.">
        <div class="wi-bracket">
          <div class="wi-col">
            <div class="wi-col-head">Quarterfinals <span>Week 14</span></div>
            <div class="wi-col-body">
              <GameCard g={bracket[0]} />
              <GameCard g={bracket[1]} />
            </div>
          </div>
          <div class="wi-col">
            <div class="wi-col-head">Semifinals <span>Week 15</span></div>
            <div class="wi-col-body">
              <GameCard g={bracket[2]} />
              <GameCard g={bracket[3]} />
            </div>
          </div>
          <div class="wi-col">
            <div class="wi-col-head">Championship <span>Weeks 16–17</span></div>
            <div class="wi-col-body">
              <GameCard g={finalGame} />
              {champId != null && (
                <div class="wi-champ"><span class="wi-trophy">🏆</span><TeamLogo team={teams.get(champId)} size={36} /><div><div class="eyebrow">Your champion</div><b>{teams.get(champId)?.name}</b></div></div>
              )}
            </div>
          </div>
        </div>
      </Section>

      <Section id="wi-results" title="Title odds with your picks" sub={result ? (nPicks ? `${result.n.toLocaleString()} of ${result.total.toLocaleString()} simulations match your picks (${pct(result.n / result.total)}).` : 'Tap a winner above and the odds update here.') : 'Loading simulations…'}>
        {nPicks > 0 && <button class="wi-reset" onClick={() => { setPicks({}); setTbPick(undefined); setTbIn([]); }}>Clear all picks</button>}
        {result && result.n === 0 && <p class="muted">None of the simulations match these picks. Some combinations can't happen together (for example, two teams that would have to play each other both winning).</p>}
        {result && result.n > 0 && (
          <div class="table-wrap"><table class="table">
            <thead><tr><th>Team</th><th class="num">Now</th><th class="num">With picks</th><th class="num">Change</th></tr></thead>
            <tbody>
              {result.rows.filter((r) => r.titleBase > 0).sort((a, b) => b.title - a.title).map((r) => (
                <tr key={r.id}>
                  <td><span class="team-cell"><TeamLogo team={teams.get(r.id)} size={22} /><span class={r.id === you ? 'you' : ''}>{shortName(teams.get(r.id))}</span></span></td>
                  <td class="num muted">{pct(r.titleBase)}</td>
                  <td class="num"><b>{r.title === 0 && r.titleBase > 0 ? <span class="neg">Out</span> : pct(r.title)}</b></td>
                  <td class="num"><Delta now={r.title} base={r.titleBase} /></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Section>

      <Section title="Consolation ladder" sub="Winners climb, losers slide. After Week 15 the two worst records play for the punishment.">
        <div class="wi-bracket wi-ladder">
          <div class="wi-col">
            <div class="wi-col-head">Ladder <span>Week 14</span></div>
            <div class="wi-col-body">
              {lad.slice(0, 3).map((g) => <GameCard key={g.key} g={g} head />)}
            </div>
          </div>
          <div class="wi-col">
            <div class="wi-col-head">Ladder <span>Week 15</span></div>
            <div class="wi-col-body">
              {lad.slice(3).map((g) => <GameCard key={g.key} g={g} head />)}
            </div>
          </div>
          <div class="wi-col">
            <div class="wi-col-head">Toilet Bowl <span>Weeks 16–17</span></div>
            <div class="wi-col-body">
            <div class="card wi-race">
              <div class="wi-game-head"><span class="eyebrow">Worst-record race</span><span class="muted">Wks 1–15</span></div>
              <p class="wi-note">Ties on record go to points for. The right column is each team's chance to land in the Toilet Bowl. Tap the two you think end up there.</p>
              {race.map((r, i) => {
                const t = teams.get(r.id)!;
                const on = tbIn.includes(r.id);
                return (
                  <div key={r.id}>
                    {i === race.length - 2 && <div class="wi-cut"><span>Toilet Bowl</span></div>}
                    <button class={`wi-race-row ${on ? 'on' : ''} ${r.tied ? 'tied' : ''}`} onClick={() => setTbIn(on ? tbIn.filter((x) => x !== r.id) : [...tbIn, r.id].slice(-2))}>
                      <TeamLogo team={t} size={22} />
                      <span class="wi-name">{t.name}</span>
                      <span class="wi-rec">{r.w}–{r.l}{r.open ? <span class="muted">{` +${r.open}`}</span> : null}</span>
                      <span class="wi-pf muted">{Math.round(r.pf).toLocaleString()} PF</span>
                      <span class="wi-odds" title="Chance to land in the Toilet Bowl, given your picks">{result ? (result.n ? pct(rowById.get(r.id)?.inTb ?? 0) : '–') : ''}</span>
                    </button>
                  </div>
                );
              })}
              {tieNote && <p class="wi-tie">{tieNote}</p>}
            </div>
            <div class="card wi-game wi-toilet">
              <div class="wi-game-head"><span class="eyebrow">Who takes the punishment?</span><span class="muted">{tbLoser != null ? 'Final' : ''}</span></div>
              {tbShown.map((id) => {
                const t = teams.get(id)!;
                return (
                  <button key={id} class={`wi-team ${(tbLoser ?? tbPick) === id ? 'on lose' : (tbLoser ?? tbPick) != null ? 'off' : ''}`} disabled={tbLoser != null} onClick={() => setTbPick(tbPick === id ? undefined : id)}>
                    <TeamLogo team={t} size={24} /><span><span class="wi-seed">{t.seed}</span>{t.name}</span>
                  </button>
                );
              })}
            </div>
            </div>
          </div>
        </div>
      </Section>
      {result && result.n > 0 && (
        <Section title="Toilet Bowl odds with your picks" sub="Chance to lose the Toilet Bowl.">
          <div class="table-wrap"><table class="table">
            <thead><tr><th>Team</th><th class="num">Now</th><th class="num">With picks</th><th class="num">Change</th></tr></thead>
            <tbody>
              {result.rows.filter((r) => r.tbBase > 0).sort((a, b) => b.tb - a.tb).map((r) => (
                <tr key={r.id}>
                  <td><span class="team-cell"><TeamLogo team={teams.get(r.id)} size={22} /><span class={r.id === you ? 'you' : ''}>{shortName(teams.get(r.id))}</span></span></td>
                  <td class="num muted">{pct(r.tbBase)}</td>
                  <td class="num"><b>{pct(r.tb)}</b></td>
                  <td class="num"><Delta now={r.tb} base={r.tbBase} bad /></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </Section>
      )}
    </>
  );
}
