import { useEffect, useMemo, useState } from 'preact/hooks';
import { Section, TeamLogo } from '../components';
import { dataUrl, pct, shortName, teamMap, useFollow, weekLabel, type LeagueState, type Team } from '../lib';

/** Fair American odds to the whole number; EVEN near 50%. */
function american(p: number): string {
  if (p <= 0.0005) return 'OFF';
  if (p >= 0.9995) return 'LOCK';
  const raw = p >= 0.5 ? (-100 * p) / (1 - p) : (100 * (1 - p)) / p;
  const r = Math.round(raw);
  if (Math.abs(r) <= 101) return 'EVEN';
  return r > 0 ? `+${r.toLocaleString()}` : `\u2212${(-r).toLocaleString()}`;
}
const returns = (p: number) => (p > 0 ? `$${(10 / p).toFixed(2)}` : '—');
const Nm = ({ t, you }: { t?: Team; you: number | null }) => <b class={t && t.id === you ? 'you' : ''}>{shortName(t)}</b>;

// Fair lines from the simulation. spreads.json holds, for the first few thousand runs of the main simulation, every
// team's total this matchup period plus who met in each later game ("slot") and what they scored. Every price here
// (a spread, a total, a parlay mixing this week and later rounds) is the share of those runs where it hits, so picks
// that move together are priced together.

type Slot = { key: string; round: string; label: string; period: number };
type Runs = { ids: number[]; period: number; runs: number; scores: Int16Array; slots: Slot[]; slotTeams: Uint8Array; slotScores: Int16Array };

const decode = (b64: string) => { const bin = atob(b64); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };

let cache: { v: number; p: Promise<Runs | null> } | null = null;
function useRuns(updatedAt: number) {
  const [d, setD] = useState<Runs | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    if (!cache || cache.v !== updatedAt) {
      cache = { v: updatedAt, p: fetch(dataUrl('spreads.json', updatedAt)).then((r) => (r.ok ? r.json() : null)).then((x) => x?.data ? {
        ids: x.ids, period: x.period, runs: x.runs, scores: new Int16Array(decode(x.data).buffer), slots: x.slots ?? [],
        slotTeams: decode(x.slotTeams ?? ''), slotScores: new Int16Array(decode(x.slotScores ?? '').buffer),
      } : null).catch(() => null) };
    }
    cache.p.then((x) => alive && setD(x));
    return () => { alive = false; };
  }, [updatedAt]);
  return d;
}

/** One game, current or later: who met in run r and their scores (tenths), or null if it wasn't played. */
type G = { id: string; title: string; href: string; at: (r: number) => [number, number, number, number] | null };

function gamesOf(s: LeagueState, d: Runs): G[] {
  const n = d.ids.length, col = new Map(d.ids.map((id, i) => [id, i]));
  const teams = teamMap(s);
  const cur: G[] = s.matchups.filter((m) => m.matchupPeriod === d.period && m.awayId != null && col.has(m.homeId) && col.has(m.awayId)).map((m) => ({
    id: m.id, title: `${shortName(teams.get(m.homeId))} vs ${shortName(teams.get(m.awayId!))}`, href: `#/game/${m.id}`,
    at: (r) => [m.homeId, m.awayId!, d.scores[r * n + col.get(m.homeId)!], d.scores[r * n + col.get(m.awayId!)!]],
  }));
  const S = d.slots.length;
  const fut: G[] = d.slots.map((sl, k) => ({
    id: sl.key, title: `${sl.label}${sameRound(d.slots, sl) ? ` ${slotNo(sl)}` : ''}`, href: `#/next/${sl.key}`,
    at: (r) => { const t = d.slotTeams[r * S + k]; return [d.ids[t & 15], d.ids[t >> 4], d.slotScores[(r * S + k) * 2], d.slotScores[(r * S + k) * 2 + 1]]; },
  }));
  return [...cur, ...fut];
}
const sameRound = (all: Slot[], sl: Slot) => all.filter((x) => x.round === sl.round).length > 1;
const slotNo = (sl: Slot) => sl.key.split('-')[1];

/** A pick. Spread: `team` + line beats its opponent. Total: both scores over/under. `vs` pins the opponent (a later
 * game's pick only counts if that matchup happens). Lines sit on the half point, so nothing pushes. */
type Leg = { g: string; kind: 'spread' | 'total'; team: number; vs: number; line: number; side?: 'over' | 'under' };
const KEY = 'llp-parlay-v2';
const half = (x: number) => Math.floor(x) + 0.5;
const readLegs = (): Leg[] => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? '[]'); } catch { return []; } };
function useLegs() {
  const [legs, set] = useState<Leg[]>(readLegs);
  useEffect(() => { const on = () => set(readLegs()); addEventListener('llp-parlay', on); return () => removeEventListener('llp-parlay', on); }, []);
  const save = (f: (cur: Leg[]) => Leg[]) => { const next = f(readLegs()); try { sessionStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ } set(next); dispatchEvent(new Event('llp-parlay')); };
  const toggle = (leg: Leg) => save((cur) => {
    const same = cur.find((l) => l.g === leg.g && l.kind === leg.kind);
    const rest = cur.filter((l) => !(l.g === leg.g && l.kind === leg.kind));
    return same && same.team === leg.team && same.vs === leg.vs && same.line === leg.line && same.side === leg.side ? rest : [...rest, leg];
  });
  return { legs, toggle, clear: () => save(() => []) };
}

function hits(leg: Leg, x: [number, number, number, number] | null) {
  if (!x) return false;
  const [a, b, sa, sb] = x;
  if (!((a === leg.team && b === leg.vs) || (b === leg.team && a === leg.vs))) return false;
  if (leg.kind === 'total') return leg.side === 'over' ? sa + sb > leg.line * 10 : sa + sb < leg.line * 10;
  const mine = a === leg.team ? sa : sb, theirs = a === leg.team ? sb : sa;
  return mine + leg.line * 10 > theirs;
}

const signed = (x: number) => `${x > 0 ? '+' : '−'}${Math.abs(x)}`;

/** This week's games, each with a spread/total slider, and links to the later rounds. */
export function Spreads({ s }: { s: LeagueState }) {
  const d = useRuns(s.updatedAt);
  const teams = teamMap(s);
  if (d === undefined) return <div class="loading"><div class="spinner" />Loading the simulations…</div>;
  const ok = d && d.period === s.currentMatchupPeriod;
  const all = ok ? gamesOf(s, d!) : [];
  const live = new Set(s.matchups.filter((m) => m.status !== 'final').map((m) => m.id));
  const now = all.filter((g) => live.has(g.id));
  return (
    <>
      <div class="share-head"><h1 class="page-title">Spreads</h1></div>
      <p class="lead">Fair odds at any spread or total, from {d ? d.runs.toLocaleString() : 'the'} full simulations of the playoffs. Slide a line, tap a side to add it to a parlay. For fun only: no house cut, no real money.</p>
      {!ok ? <div class="card muted">No games to price right now.</div> : (
        <>
          <ParlayBar s={s} d={d!} all={all} />
          {now.map((g) => { const m = s.matchups.find((x) => x.id === g.id); return <LineCard key={g.id} g={g} d={d!} teams={teams} live={m && m.status === 'live' ? [m.homePoints, m.awayPoints] : undefined} />; })}
          {d!.slots.length > 0 && (
            <Section title="Later games" sub="Lines for every possible matchup, and who's likely to be in each game.">
              <div class="flat">
                {all.filter((g) => !live.has(g.id) && d!.slots.some((x) => x.key === g.id)).map((g) => <NextRow key={g.id} g={g} d={d!} s={s} teams={teams} />)}
              </div>
            </Section>
          )}
          <ParlaySlip s={s} d={d!} all={all} />
        </>
      )}
    </>
  );
}

/** Who meets how often in a game, as [a, b, count] with a < b in the team list. */
function pairsOf(g: G, R: number) {
  const m = new Map<string, [number, number, number]>();
  for (let r = 0; r < R; r++) {
    const x = g.at(r); if (!x) continue;
    const [a, b] = x[0] < x[1] ? [x[0], x[1]] : [x[1], x[0]];
    const k = `${a}-${b}`; const e = m.get(k); if (e) e[2]++; else m.set(k, [a, b, 1]);
  }
  return [...m.values()].sort((x, y) => y[2] - x[2]);
}

function NextRow({ g, d, s, teams }: { g: G; d: Runs; s: LeagueState; teams: Map<number, Team> }) {
  const sl = d.slots.find((x) => x.key === g.id)!;
  const top = useMemo(() => pairsOf(g, d.runs)[0], [g.id, d]);
  return (
    <a class="rowl" href={g.href}>
      <span class="m"><b>{g.title}</b><small>{weekLabel(sl.period)} · most likely {top ? `${shortName(teams.get(top[0]))} vs ${shortName(teams.get(top[1]))} (${pct(top[2] / d.runs)})` : '—'}</small></span>
      <span class="v">›</span>
    </a>
  );
}

/** A later game's page: who's likely to be in it, every possible matchup, and lines for any of them. */
export function NextGame({ s, slotKey }: { s: LeagueState; slotKey: string }) {
  const d = useRuns(s.updatedAt);
  const teams = teamMap(s);
  const [pick, setPick] = useState<string | null>(null);
  const you = useFollow();
  if (d === undefined) return <div class="loading"><div class="spinner" />Loading the simulations…</div>;
  const sl = d?.slots.find((x) => x.key === slotKey);
  if (!d || !sl) return <div class="card muted">This game isn't on the schedule any more. <a href="#/spreads">See the spreads</a>.</div>;
  const all = gamesOf(s, d), g = all.find((x) => x.id === slotKey)!;
  const R = d.runs;
  const pairs = pairsOf(g, R);
  const inIt = new Map<number, { in: number; won: number }>();
  for (let r = 0; r < R; r++) {
    const x = g.at(r); if (!x) continue;
    for (const [t, mine, theirs] of [[x[0], x[2], x[3]], [x[1], x[3], x[2]]]) {
      const e = inIt.get(t) ?? { in: 0, won: 0 }; e.in++; if (mine > theirs) e.won++; inIt.set(t, e);
    }
  }
  const who = [...inIt].sort((a, b) => b[1].in - a[1].in);
  const key = pick ?? (pairs[0] ? `${pairs[0][0]}-${pairs[0][1]}` : '');
  const chosen = pairs.find((p) => `${p[0]}-${p[1]}` === key) ?? pairs[0];
  return (
    <>
      <a class="back" href="#/spreads">← Spreads</a>
      <div class="share-head"><h1 class="page-title">{g.title}</h1></div>
      <p class="lead">{weekLabel(sl.period)}. Who plays depends on earlier results, so everything here comes from the {R.toLocaleString()} simulated playoffs.</p>
      <ParlayBar s={s} d={d} all={all} />
      <Section title="Who's likely to be in it" sub={sl.round === 'toilet' ? 'Chance to play in this game, and to play in it and win. The loser finishes last.' : 'Chance to play in this game, and to play in it and win.'}>
        <div class="flat">
          {who.map(([t, e]) => (
            <a class="rowl" key={t} href={`#/team/${t}`}>
              <TeamLogo team={teams.get(t)} size={28} />
              <span class="m"><b class={t === you ? 'you' : ''}>{teams.get(t)?.name}</b><span class="meter"><i style={{ width: `${(e.in / R) * 100}%` }} /></span><small>plays in it and wins: {pct(e.won / R)}</small></span>
              <span class="v num">{pct(e.in / R)}</span>
            </a>
          ))}
        </div>
      </Section>
      <Section title="Possible matchups" sub="How often each pairing happens. Tap one to see its lines below.">
        <div class="flat">
          {pairs.filter((p) => p[2] / R >= 0.002).map(([a, b, c]) => {
            let aw = 0; for (let r = 0; r < R; r++) { const x = g.at(r); if (x && ((x[0] === a && x[1] === b && x[2] > x[3]) || (x[1] === a && x[0] === b && x[3] > x[2]))) aw++; }
            const k = `${a}-${b}`;
            return (
              <button class={`rowl np-pair ${k === key ? 'on' : ''}`} key={k} onClick={() => { setPick(k); document.getElementById('np-lines')?.scrollIntoView({ behavior: 'smooth' }); }}>
                <span class="m"><b>{shortName(teams.get(a))} vs {shortName(teams.get(b))}</b><small>if it happens, {shortName(teams.get(aw / c >= 0.5 ? a : b))} wins {pct(Math.max(aw / c, 1 - aw / c))}</small></span>
                <span class="v num">{pct(c / R)}<small>happens</small></span>
              </button>
            );
          })}
        </div>
      </Section>
      <div id="np-lines" class="np-lines">
        {chosen && <LineCard key={key} g={g} d={d} teams={teams} pair={[chosen[0], chosen[1]]} />}
      </div>
      <ParlaySlip s={s} d={d} all={all} />
    </>
  );
}

/** Spread and total for one pairing in one game: a slider over half-point lines and a histogram of outcomes. */
function LineCard({ g, d, teams, pair, live }: { g: G; d: Runs; teams: Map<number, Team>; pair?: [number, number]; live?: [number, number] }) {
  const R = d.runs;
  const { legs, toggle } = useLegs();
  const you = useFollow();
  const [A, B] = pair ?? (() => { const x = g.at(0)!; return [x[0], x[1]] as [number, number]; })();
  // Runs where these two met: A's margin and the total, sorted, in points.
  const { margins, totals, share } = useMemo(() => {
    const mg: number[] = [], tt: number[] = [];
    for (let r = 0; r < R; r++) {
      const x = g.at(r); if (!x) continue;
      if (x[0] === A && x[1] === B) { mg.push((x[2] - x[3]) / 10); tt.push((x[2] + x[3]) / 10); }
      else if (x[0] === B && x[1] === A) { mg.push((x[3] - x[2]) / 10); tt.push((x[2] + x[3]) / 10); }
    }
    return { margins: Float64Array.from(mg).sort(), totals: Float64Array.from(tt).sort(), share: mg.length / R };
  }, [g.id, A, B, d]);
  const [kind, setKind] = useState<'spread' | 'total'>('spread');
  const [line, setLine] = useState<number | null>(null);
  if (!margins.length) return null;
  const q = (arr: Float64Array, p: number) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor(p * arr.length)))];
  const medM = q(margins, 0.5), medT = q(totals, 0.5);
  const fair = kind === 'spread' ? half(-medM) : half(medT);
  const L = line ?? fair;
  const lo = kind === 'spread' ? half(-q(margins, 0.995)) : half(q(totals, 0.005));
  const hi = kind === 'spread' ? half(-q(margins, 0.005)) : half(q(totals, 0.995));
  const above = (arr: Float64Array, x: number) => { let a = 0, b = arr.length; while (a < b) { const c = (a + b) >> 1; if (arr[c] > x) b = c; else a = c + 1; } return (arr.length - a) / arr.length; };
  // A covers L when its margin + L > 0; over when the total > L.
  const pFirst = kind === 'spread' ? above(margins, -L) : above(totals, L);
  const tA = teams.get(A), tB = teams.get(B);
  const covers = (x: number) => (x > 0 ? `wins, or loses by ${Math.floor(x)} or fewer` : `wins by ${Math.ceil(-x)} or more`);
  const opts: { leg: Leg; label: string; means: string; p: number }[] = kind === 'spread'
    ? [{ leg: { g: g.id, kind, team: A, vs: B, line: L }, label: `${shortName(tA)} ${signed(L)}`, means: covers(L), p: pFirst },
       { leg: { g: g.id, kind, team: B, vs: A, line: -L }, label: `${shortName(tB)} ${signed(-L)}`, means: covers(-L), p: 1 - pFirst }]
    : [{ leg: { g: g.id, kind, team: A, vs: B, line: L, side: 'over' }, label: `Over ${L}`, means: `${Math.ceil(L)}+ points combined`, p: pFirst },
       { leg: { g: g.id, kind, team: A, vs: B, line: L, side: 'under' }, label: `Under ${L}`, means: `${Math.floor(L)} or fewer combined`, p: 1 - pFirst }];
  const winA = above(margins, 0);
  const isIn = (leg: Leg) => legs.some((l) => l.g === leg.g && l.kind === leg.kind && l.line === leg.line && l.side === leg.side && ((l.team === leg.team && l.vs === leg.vs) || (leg.kind === 'total' && l.team === leg.vs && l.vs === leg.team)));
  const fav = medM >= 0 ? tA : tB;
  return (
    <div class="card sp-game">
      <div class="sp-head">
        <span class="sp-teams"><TeamLogo team={tA} size={26} /><Nm t={tA} you={you} /><span class="muted">vs</span><Nm t={tB} you={you} /><TeamLogo team={tB} size={26} /></span>
        <div class="seg sp-seg">
          <button class={kind === 'spread' ? 'on' : ''} onClick={() => { setKind('spread'); setLine(null); }}>Spread</button>
          <button class={kind === 'total' ? 'on' : ''} onClick={() => { setKind('total'); setLine(null); }}>Total</button>
        </div>
      </div>
      <p class="muted small sp-sum">
        {live && <><span class="pill live sm"><span class="dot" />Live</span> {shortName(tA)} {live[0].toFixed(1)}–{live[1].toFixed(1)} · </>}
        Projected final: {shortName(fav)} by {Math.abs(medM).toFixed(1)}, total {medT.toFixed(1)} · {shortName(winA >= 0.5 ? tA : tB)} wins {pct(Math.max(winA, 1 - winA))}
        {share < 0.999 ? ` · this matchup happens ${pct(share)}` : ''}
        {!pair && <> · <a href={g.href}>Game ›</a></>}
      </p>
      <Hist arr={kind === 'spread' ? margins : totals} cut={kind === 'spread' ? -L : L} />
      <div class="sp-ends muted small"><span>← {kind === 'spread' ? `${shortName(tB)} covers` : 'Under'}</span><span>{kind === 'spread' ? `${shortName(tA)} covers` : 'Over'} →</span></div>
      <div class="sp-slider">
        {kind === 'spread' ? <>
          <button onClick={() => setLine(Math.min(hi, L + 1))} aria-label="Move line left">−</button>
          <input type="range" min={-Math.max(hi, lo + 1)} max={-lo} step={1} value={-L} onInput={(e) => setLine(-Number((e.target as HTMLInputElement).value))} aria-label="Spread" />
          <button onClick={() => setLine(Math.max(lo, L - 1))} aria-label="Move line right">+</button>
        </> : <>
          <button onClick={() => setLine(Math.max(lo, L - 1))} aria-label="Lower total">−</button>
          <input type="range" min={lo} max={Math.max(hi, lo + 1)} step={1} value={L} onInput={(e) => setLine(Number((e.target as HTMLInputElement).value))} aria-label="Total" />
          <button onClick={() => setLine(Math.min(hi, L + 1))} aria-label="Raise total">+</button>
        </>}
      </div>
      <div class="sp-sides">
        {opts.map((o) => (
          <button key={o.label} class={`sp-side ${isIn(o.leg) ? 'on' : ''}`} onClick={() => toggle(o.leg)}>
            <span class="sp-l">{o.label}</span>
            <span class="sp-m muted">{o.means}</span>
            <span class="sp-p"><b>{pct(o.p)}</b> <span class="muted">{american(o.p)}</span></span>
            <span class="sp-add">{isIn(o.leg) ? '✓ In parlay' : '+ Parlay'}</span>
          </button>
        ))}
      </div>
      {share < 0.999 && <p class="muted small">These odds assume the matchup happens. In a parlay, the pick also needs this matchup to happen.</p>}
      {line != null && <button class="more-btn sp-reset" onClick={() => setLine(null)}>Back to the fair line ({kind === 'spread' ? `${shortName(tA)} ${signed(fair)}` : fair})</button>}
    </div>
  );
}

function useParlay(d: Runs, all: G[]) {
  const { legs, toggle, clear } = useLegs();
  const byId = new Map(all.map((g) => [g.id, g]));
  const valid = legs.filter((l) => byId.has(l.g));
  const chance = (ls: Leg[]) => {
    if (!ls.length) return 0;
    let hit = 0;
    for (let r = 0; r < d.runs; r++) if (ls.every((l) => hits(l, byId.get(l.g)!.at(r)))) hit++;
    return hit / d.runs;
  };
  return { legs: valid, toggle, clear, chance, byId };
}

function ParlayBar({ s, d, all }: { s: LeagueState; d: Runs; all: G[] }) {
  const { legs, chance } = useParlay(d, all);
  if (!legs.length) return null;
  const p = chance(legs);
  return (
    <a class="wi-sticky" href="#parlay" onClick={(e) => { e.preventDefault(); document.getElementById('parlay')?.scrollIntoView({ behavior: 'smooth' }); }}>
      <span class="wi-sticky-h">Your parlay · {legs.length} pick{legs.length > 1 ? 's' : ''}</span>
      <b>{pct(p)}</b><span>{american(p)}</span><span class="muted">$10 returns {returns(p)}</span>
      <span class="wi-sticky-more">See ↓</span>
    </a>
  );
}

function ParlaySlip({ s, d, all }: { s: LeagueState; d: Runs; all: G[] }) {
  const { legs, toggle, clear, chance, byId } = useParlay(d, all);
  const teams = teamMap(s);
  const p = chance(legs), indep = legs.reduce((x, l) => x * chance([l]), 1);
  const name = (l: Leg) => {
    const g = byId.get(l.g)!;
    const who = `${shortName(teams.get(l.team))} vs ${shortName(teams.get(l.vs))}`;
    return l.kind === 'total' ? `${who}: ${l.side} ${l.line}` : `${shortName(teams.get(l.team))} ${signed(l.line)} vs ${shortName(teams.get(l.vs))}` + (g.href.startsWith('#/next') ? ` · ${g.title}` : '');
  };
  return (
    <Section title="Your parlay" id="parlay" sub="Every pick has to hit, and picks in later games also need that matchup to happen. Picks that move together are priced together, from the same simulated runs. Mix this week and later rounds freely.">
      {legs.length === 0 ? <div class="card muted">Tap a side on any game to add it.</div> : (
        <div class="card pl-slip">
          {legs.map((l) => (
            <div class="pl-leg" key={`${l.g}-${l.kind}`}>
              <span>{name(l)}</span><span class="muted small">{pct(chance([l]))}</span>
              <button class="pl-x" onClick={() => toggle(l)} aria-label="Remove pick">✕</button>
            </div>
          ))}
          <div class="pl-sum">
            <div><span class="muted small">Chance all hit</span><b>{pct(p)}</b></div>
            <div><span class="muted small">Fair odds</span><b>{american(p)}</b></div>
            <div><span class="muted small">$10 bet returns</span><b>{returns(p)}</b></div>
          </div>
          {p > 0 && <p class="muted small">The {returns(p)} includes your $10.{legs.length > 1 && Math.abs(p - indep) >= 0.02 ? ` These picks are linked: priced one by one they'd be ${pct(indep)} (${american(indep)}).` : ''}</p>}
          <button class="more-btn" onClick={clear}>Clear parlay</button>
        </div>
      )}
    </Section>
  );
}

/** Outcome histogram with the line marked: bars past the line (the first-listed side's wins) are bright. */
function Hist({ arr, cut }: { arr: Float64Array; cut: number }) {
  const B = 36, W = 320, Hh = 56;
  const lo = arr[Math.floor(arr.length * 0.005)], hi = arr[Math.min(arr.length - 1, Math.floor(arr.length * 0.995))];
  const span = Math.max(1, hi - lo), bw = span / B;
  const counts = new Array(B).fill(0);
  for (const v of arr) { const b = Math.floor((v - lo) / bw); if (b >= 0 && b < B) counts[b]++; }
  const max = Math.max(...counts, 1);
  const x = (v: number) => ((v - lo) / span) * W;
  return (
    <svg class="sp-hist" viewBox={`0 0 ${W} ${Hh + 4}`} preserveAspectRatio="none" aria-hidden="true">
      {counts.map((c, i) => {
        const mid = lo + (i + 0.5) * bw;
        return <rect key={i} x={(i * W) / B + 0.5} width={W / B - 1} y={Hh - (c / max) * Hh} height={(c / max) * Hh} rx={1.5} fill={mid > cut ? 'var(--text)' : 'var(--g4)'} />;
      })}
      {cut >= lo && cut <= hi && <line x1={x(cut)} x2={x(cut)} y1={0} y2={Hh + 4} stroke="var(--text)" stroke-width={2} stroke-dasharray="3 2" />}
    </svg>
  );
}
