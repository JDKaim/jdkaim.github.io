import { useEffect, useMemo, useState } from 'preact/hooks';
import { Section, TeamLogo } from '../components';
import { american, dataUrl, pct, shortName, teamMap, type LeagueState, type Matchup, type Team } from '../lib';

/** Joint simulated totals for this matchup period: scores[r * n + i] = team ids[i]'s total in run r, in tenths. */
type Runs = { ids: number[]; period: number; runs: number; scores: Int16Array };

function useRuns(updatedAt: number) {
  const [d, setD] = useState<Runs | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    fetch(dataUrl('spreads.json', updatedAt))
      .then((r) => (r.ok ? r.json() : null))
      .then((x) => {
        if (!alive) return;
        if (!x?.data) return setD(null);
        const bin = atob(x.data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        setD({ ids: x.ids, period: x.period, runs: x.runs, scores: new Int16Array(bytes.buffer) });
      })
      .catch(() => alive && setD(null));
    return () => { alive = false; };
  }, [updatedAt]);
  return d;
}

/** A pick: home spread (home + line beats away) or the game total. Lines are always on the half point, so nothing pushes. */
type Leg = { m: string; kind: 'spread' | 'total'; side: 'home' | 'away' | 'over' | 'under'; line: number };
const KEY = 'llp-parlay';
const half = (x: number) => Math.floor(x) + 0.5;

function legHits(leg: Leg, h: number, a: number) {
  if (leg.kind === 'total') return leg.side === 'over' ? h + a > leg.line * 10 : h + a < leg.line * 10;
  const homeCovers = h + leg.line * 10 > a;
  return leg.side === 'home' ? homeCovers : !homeCovers;
}

/** Fair odds at any line: slide the spread or total and see each side's chance. Parlays count runs where every pick hits. */
export function Spreads({ s }: { s: LeagueState }) {
  const runs = useRuns(s.updatedAt);
  const teams = teamMap(s);
  const games = s.matchups.filter((m) => m.matchupPeriod === s.currentMatchupPeriod && m.awayId != null && m.status !== 'final');
  const [legs, setLegs] = useState<Leg[]>(() => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? '[]'); } catch { return []; } });
  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(legs)); } catch { /* private mode */ } }, [legs]);
  const col = useMemo(() => new Map((runs?.ids ?? []).map((id, i) => [id, i])), [runs]);
  const live = legs.filter((l) => games.some((m) => m.id === l.m));

  if (runs === undefined) return <div class="loading"><div class="spinner" />Loading the simulations…</div>;
  const ok = runs && runs.period === s.currentMatchupPeriod;
  const n = runs?.ids.length ?? 0, R = runs?.runs ?? 0;
  const at = (r: number, id: number) => runs!.scores[r * n + col.get(id)!];
  const chance = (ls: Leg[]) => {
    if (!ok || !ls.length) return 0;
    const ms = ls.map((l) => games.find((m) => m.id === l.m)!);
    let hit = 0;
    for (let r = 0; r < R; r++) if (ls.every((l, k) => legHits(l, at(r, ms[k].homeId), at(r, ms[k].awayId!)))) hit++;
    return hit / R;
  };
  const toggle = (leg: Leg) => setLegs((cur) => {
    const same = cur.find((l) => l.m === leg.m && l.kind === leg.kind);
    const rest = cur.filter((l) => !(l.m === leg.m && l.kind === leg.kind));
    return same && same.side === leg.side && same.line === leg.line ? rest : [...rest, leg];
  });

  const joint = chance(live);
  const indep = live.reduce((p, l) => p * chance([l]), 1);
  const legName = (l: Leg) => {
    const m = games.find((x) => x.id === l.m)!;
    if (l.kind === 'total') return `${shortName(teams.get(m.homeId))}–${shortName(teams.get(m.awayId!))} ${l.side === 'over' ? 'over' : 'under'} ${l.line}`;
    const id = l.side === 'home' ? m.homeId : m.awayId!, line = l.side === 'home' ? l.line : -l.line;
    return `${shortName(teams.get(id))} ${line > 0 ? '+' : '−'}${Math.abs(line)}`;
  };

  return (
    <>
      <div class="share-head"><h1 class="page-title">Spreads</h1></div>
      <p class="lead">Fair odds for every game this week at any spread or total, from {R ? R.toLocaleString() : 'the'} full simulations of the week. Slide a line, tap a side to add it to a parlay. For fun only: no house cut, no real money.</p>
      {!ok ? <div class="card muted">No games to price right now. Lines appear once this week's simulation runs.</div> : (
        <>
          {live.length > 0 && (
            <a class="wi-sticky" href="#parlay" onClick={(e) => { e.preventDefault(); document.getElementById('parlay')?.scrollIntoView({ behavior: 'smooth' }); }}>
              <span class="wi-sticky-h">Your parlay · {live.length} pick{live.length > 1 ? 's' : ''}</span>
              <b>{pct(joint)}</b><span>{american(joint)}</span><span class="muted">$10 pays {joint > 0 ? `$${(10 / joint).toFixed(2)}` : '—'}</span>
              <span class="wi-sticky-more">See ↓</span>
            </a>
          )}
          {games.map((m) => <GameLines key={m.id} m={m} teams={teams} R={R} at={at} legs={legs} toggle={toggle} />)}
          <Section title="Your parlay" id="parlay" sub="Every pick has to hit. Odds come from the same simulated runs, so picks that move together (like two teams sharing an NFL game) are priced together.">
            {live.length === 0 ? <div class="card muted">Tap a side on any game above to add it.</div> : (
              <div class="card pl-slip">
                {live.map((l) => (
                  <div class="pl-leg" key={`${l.m}-${l.kind}`}>
                    <span>{legName(l)}</span><span class="muted small">{pct(chance([l]))}</span>
                    <button class="pl-x" onClick={() => toggle(l)} aria-label="Remove pick">✕</button>
                  </div>
                ))}
                <div class="pl-sum">
                  <div><span class="muted small">Chance all hit</span><b>{pct(joint)}</b></div>
                  <div><span class="muted small">Fair odds</span><b>{american(joint)}</b></div>
                  <div><span class="muted small">$10 pays</span><b>{joint > 0 ? `$${(10 / joint).toFixed(2)}` : '—'}</b></div>
                </div>
                {live.length > 1 && <p class="muted small">If these games had nothing to do with each other it would be {pct(indep)} ({american(indep)}).</p>}
                <button class="more-btn" onClick={() => setLegs([])}>Clear parlay</button>
              </div>
            )}
          </Section>
        </>
      )}
    </>
  );
}

function GameLines({ m, teams, R, at, legs, toggle }: { m: Matchup; teams: Map<number, Team>; R: number; at: (r: number, id: number) => number; legs: Leg[]; toggle: (l: Leg) => void }) {
  const H = teams.get(m.homeId), A = teams.get(m.awayId!);
  // Margins and totals for this game, sorted, in points.
  const { margins, totals } = useMemo(() => {
    const mg = new Float64Array(R), tt = new Float64Array(R);
    for (let r = 0; r < R; r++) { const h = at(r, m.homeId), a = at(r, m.awayId!); mg[r] = (h - a) / 10; tt[r] = (h + a) / 10; }
    return { margins: mg.sort(), totals: tt.sort() };
  }, [R, at, m.id]);
  const q = (arr: Float64Array, p: number) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor(p * arr.length)))];
  const medM = q(margins, 0.5), medT = q(totals, 0.5);
  const [kind, setKind] = useState<'spread' | 'total'>('spread');
  // Home spread: home + line beats away. Fair line = minus the median margin, on the half point.
  const fairS = half(-medM), fairT = half(medT);
  const [line, setLine] = useState<number | null>(null);
  const L = line ?? (kind === 'spread' ? fairS : fairT);
  const lo = kind === 'spread' ? half(-q(margins, 0.995)) : half(q(totals, 0.005));
  const hi = kind === 'spread' ? half(-q(margins, 0.005)) : half(q(totals, 0.995));
  const above = (arr: Float64Array, x: number) => { let a = 0, b = arr.length; while (a < b) { const c = (a + b) >> 1; if (arr[c] > x) b = c; else a = c + 1; } return (arr.length - a) / arr.length; };
  // P(home covers) = P(margin > -L); P(over) = P(total > L).
  const pA = kind === 'spread' ? above(margins, -L) : above(totals, L);
  const sides = kind === 'spread'
    ? [{ side: 'home' as const, label: `${shortName(H)} ${L > 0 ? '+' : '−'}${Math.abs(L)}`, p: pA, team: H }, { side: 'away' as const, label: `${shortName(A)} ${-L > 0 ? '+' : '−'}${Math.abs(L)}`, p: 1 - pA, team: A }]
    : [{ side: 'over' as const, label: `Over ${L}`, p: pA }, { side: 'under' as const, label: `Under ${L}`, p: 1 - pA }];
  const picked = (side: string) => legs.some((l) => l.m === m.id && l.kind === kind && l.side === side && l.line === L);
  const fav = medM >= 0 ? H : A;
  return (
    <div class="card sp-game">
      <div class="sp-head">
        <span class="sp-teams"><TeamLogo team={H} size={26} /><b>{shortName(H)}</b><span class="muted">vs</span><b>{shortName(A)}</b><TeamLogo team={A} size={26} /></span>
        <span class="muted small">{m.label}{m.status === 'live' ? ' · live' : ''}</span>
      </div>
      <p class="muted small">Typical result: {shortName(fav)} by {Math.abs(medM).toFixed(1)} · total {medT.toFixed(1)}</p>
      <div class="seg sp-seg">
        <button class={kind === 'spread' ? 'on' : ''} onClick={() => { setKind('spread'); setLine(null); }}>Spread</button>
        <button class={kind === 'total' ? 'on' : ''} onClick={() => { setKind('total'); setLine(null); }}>Total</button>
      </div>
      <Hist arr={kind === 'spread' ? margins : totals} cut={kind === 'spread' ? -L : L} flip={kind === 'spread'} />
      <div class="sp-slider">
        <button onClick={() => setLine(Math.max(lo, L - 1))} aria-label="Lower line">−</button>
        <input type="range" min={lo} max={Math.max(hi, lo + 1)} step={1} value={L} onInput={(e) => setLine(Number((e.target as HTMLInputElement).value))} aria-label={kind === 'spread' ? 'Spread' : 'Total'} />
        <button onClick={() => setLine(Math.min(hi, L + 1))} aria-label="Raise line">+</button>
      </div>
      <div class="sp-sides">
        {sides.map((x) => (
          <button key={x.side} class={`sp-side ${picked(x.side) ? 'on' : ''}`} onClick={() => toggle({ m: m.id, kind, side: x.side, line: L })}>
            <span class="sp-l">{x.label}</span>
            <span class="sp-p"><b>{pct(x.p)}</b> <span class="muted">{american(x.p)}</span></span>
            <span class="sp-add">{picked(x.side) ? '✓ In parlay' : '+ Parlay'}</span>
          </button>
        ))}
      </div>
      {line != null && <button class="more-btn sp-reset" onClick={() => setLine(null)}>Back to the fair line ({kind === 'spread' ? `${shortName(H)} ${fairS > 0 ? '+' : '−'}${Math.abs(fairS)}` : fairT})</button>}
    </div>
  );
}

/** Outcome histogram with the line marked: bars past the line (the first-listed side's wins) are bright. */
function Hist({ arr, cut, flip }: { arr: Float64Array; cut: number; flip: boolean }) {
  const B = 36, W = 320, Hh = 56;
  const lo = arr[Math.floor(arr.length * 0.005)], hi = arr[Math.floor(arr.length * 0.995)];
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
      {cut >= lo && cut <= hi && <line x1={x(cut)} x2={x(cut)} y1={0} y2={Hh + 4} stroke="var(--bad)" stroke-width={2} />}
      {flip && 0 >= lo && 0 <= hi && <line x1={x(0)} x2={x(0)} y1={Hh - 2} y2={Hh + 4} stroke="var(--text-2)" stroke-width={1} />}
    </svg>
  );
}
