import { useEffect, useState } from 'preact/hooks';
import { Section, ShareButton, TeamLogo } from '../components';
import { dataUrl, pts, teamMap, type LeagueState } from '../lib';
import type { StartSit } from '../../../server/src/startsit';
import type { ReviewDraftPick, ReviewPickup, ReviewPlayer, ReviewTrade, SeasonReview } from '../../../server/src/types';

type Tab = 'office' | 'trades' | 'calc' | 'pickups' | 'draft' | 'startsit';
const TABS: [Tab, string][] = [['office', 'Front office'], ['trades', 'Trades'], ['calc', 'Trade calculator'], ['pickups', 'Pickups'], ['draft', 'Draft'], ['startsit', 'Start/sit']];

const GRADES = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D', 'F'];
const CUTS = [40, 25, 15, 8, 3, -3, -8, -15, -25, -40];
/** A letter grade for points added, on a scale stretched by `unit` (1 for trades and pickups). */
const gradeOf = (v: number, unit = 1) => GRADES[CUTS.findIndex((c) => v >= c * unit)] ?? 'F';
/** A curve for ranking the 12 teams against each other: best gets an A+, worst an F. */
const CURVE = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'F'];
const curved = (rank: number, n: number) => CURVE[Math.min(CURVE.length - 1, Math.floor((rank / Math.max(1, n)) * CURVE.length))];
function Grade({ g, title }: { g: string; title?: string }) {
  const c = g === 'INC' ? 'inc' : g[0].toLowerCase();
  return <span class={`sr-grade g-${c}`} title={title}>{g}</span>;
}

function useReview(season: number, updatedAt: number) {
  const [data, setData] = useState<SeasonReview | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    fetch(dataUrl(`review-${season}.json`, updatedAt)).then((r) => (r.ok ? r.json() : null)).then((x) => alive && setData(x)).catch(() => alive && setData(null));
    return () => { alive = false; };
  }, [season, updatedAt]);
  return data;
}

/** A signed points-added figure, green or red. */
const Por = ({ v, big }: { v: number; big?: boolean }) => (
  <span class={`sr-por ${v > 0.05 ? 'up' : v < -0.05 ? 'down' : ''} ${big ? 'big' : ''}`}>{v > 0.05 ? '+' : v < -0.05 ? '−' : ''}{pts(Math.abs(v))}</span>
);

/** A D/ST's NFL team from its name ("Vikings D/ST"); the build does the same for the share cards (server/src/share.ts). */
const NICK: Record<string, string> = {
  Cardinals: 'ari', Falcons: 'atl', Ravens: 'bal', Bills: 'buf', Panthers: 'car', Bears: 'chi', Bengals: 'cin', Browns: 'cle', Cowboys: 'dal', Broncos: 'den',
  Lions: 'det', Packers: 'gb', Texans: 'hou', Colts: 'ind', Jaguars: 'jax', Chiefs: 'kc', Raiders: 'lv', Chargers: 'lac', Rams: 'lar', Dolphins: 'mia',
  Vikings: 'min', Patriots: 'ne', Saints: 'no', Giants: 'nyg', Jets: 'nyj', Eagles: 'phi', Steelers: 'pit', '49ers': 'sf', Seahawks: 'sea', Buccaneers: 'tb',
  Titans: 'ten', Commanders: 'wsh',
};

function Shot({ p }: { p: ReviewPlayer }) {
  const [broken, setBroken] = useState(false);
  const nick = String(p.name ?? '').replace(/\s*D\/ST$/, '');
  const dst = p.pos === 'D/ST' && Object.hasOwn(NICK, nick) ? NICK[nick] : undefined;
  const src = dst ? `https://a.espncdn.com/i/teamlogos/nfl/500/${dst}.png` : p.id > 0 ? `https://a.espncdn.com/i/headshots/nfl/players/full/${p.id}.png` : '';
  return (
    <span class={`sr-shot${dst ? ' dst' : ''}`}>
      {src && !broken ? <img src={src} width={40} height={40} alt="" loading="lazy" onError={() => setBroken(true)} />
        : <span>{p.pos === 'D/ST' ? 'DST' : String(p.name ?? '').split(' ').map((w) => w[0]).join('').slice(0, 2)}</span>}
    </span>
  );
}

function Office({ r, s }: { r: SeasonReview; s: LeagueState }) {
  const teams = teamMap(s);
  const rows = [...r.teams].map((t) => ({ ...t, total: t.draft + t.pickups + t.trades })).sort((a, b) => b.total - a.total);
  return (
    <Section title="Front office rankings" sub="Points each team's moves added to its starting lineups, above a replacement-level starter. Draft counts drafted players while they stayed on the team; trades are what came in minus what the other side got.">
      <div class="sr-share-row"><ShareButton slug="office" label="Share rankings" /></div>
      <div class="card table-wrap">
        <table class="table">
          <thead><tr><th>Team</th><th class="num">Draft</th><th class="num">Pickups</th><th class="num">Trades</th><th class="num">Total</th><th class="num">Grade</th></tr></thead>
          <tbody>
            {rows.map((t, k) => (
              <tr key={t.team}>
                <td><span class="sr-team"><TeamLogo team={teams.get(t.team)} size={22} /><b>{teams.get(t.team)?.name ?? `Team ${t.team}`}</b></span></td>
                <td class="num"><Por v={t.draft} /></td>
                <td class="num"><Por v={t.pickups} /><span class="muted small"> ({t.moves})</span></td>
                <td class="num"><Por v={t.trades} /></td>
                <td class="num"><Por v={t.total} big /></td>
                <td class="num"><Grade g={curved(k, rows.length)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function TradeCard({ t, s, through, slug }: { t: ReviewTrade; s: LeagueState; through: number; slug: string }) {
  const teams = teamMap(s);
  const best = Math.max(...t.sides.map((x) => x.por));
  const second = [...t.sides.map((x) => x.por)].sort((a, b) => b - a)[1] ?? 0;
  const early = t.week > through || t.sides.every((x) => x.got.every((g) => g.starts === 0));
  const winner = early ? null : t.sides.find((x) => x.por === best && best - second >= 1);
  return (
    <div class="card sr-trade">
      <div class="sr-trade-head">
        <b>Before week {t.week}{t.sides.length > 2 ? ` · ${t.sides.length} teams` : ''}</b>
        <span class="muted small sr-trade-meta"><span>{early ? 'too soon to tell' : winner ? <>won by <b>{teams.get(winner.team)?.name}</b>, {pts(best - second)} pts</> : 'about even so far'}</span><ShareButton slug={slug} /></span>
      </div>
      <div class="sr-sides" style={{ gridTemplateColumns: `repeat(${Math.min(3, t.sides.length)}, minmax(0, 1fr))` }}>
        {t.sides.map((x) => (
          <div key={x.team} class={`sr-side ${winner?.team === x.team ? 'win' : ''}`}>
            <div class="sr-side-head">
              <div class="sr-team"><TeamLogo team={teams.get(x.team)} size={24} /><b>{teams.get(x.team)?.name}</b></div>
              <Grade g={early ? 'INC' : gradeOf(x.por - t.sides.filter((o) => o !== x).reduce((a, o) => a + o.por, 0) / Math.max(1, t.sides.length - 1))} title="Points added minus what the other side added" />
            </div>
            <div class="muted small">got</div>
            {x.got.length ? x.got.map((g) => (
              <div class="sr-got" key={g.player.id}>
                <Shot p={g.player} />
                <div class="sr-who"><b>{g.player.name}</b><span class="muted small">{g.player.pos} · {g.weeks ? `started ${g.starts} of ${g.weeks} wk${g.until ? `, gone after wk ${g.until}` : ''}` : 'moved on before playing for them'}</span></div>
                <Por v={g.por} />
              </div>
            )) : <div class="muted small">nobody who stayed</div>}
            <div class="sr-sum">added <Por v={x.por} big /></div>
          </div>
        ))}
      </div>
    </div>
  );
}

function PickupRow({ p, s, share }: { p: ReviewPickup; s: LeagueState; share?: boolean }) {
  const teams = teamMap(s);
  return (
    <div class="sr-row">
      <Shot p={p.player} />
      <div class="sr-who">
        <span class="sr-name"><b>{p.player.name}</b>{share && <ShareButton slug={`pickup-${Math.abs(p.player.id)}-${p.team}`} />}</span>
        <span class="muted small">{p.player.pos} · {teams.get(p.team)?.name} · {p.kind} add, week {p.week}{p.droppedBy ? ` · dropped by ${teams.get(p.droppedBy)?.name}` : ''}</span>
        <span class="muted small">started {p.starts} of {p.weeks} weeks for {pts(p.pts)} pts{p.until ? ` · let go after week ${p.until}` : ''}</span>
      </div>
      <div class="sr-end"><Por v={p.por} big /><Grade g={gradeOf(p.por)} /></div>
    </div>
  );
}

function DraftRow({ d, s, share, kind = 'steal' }: { d: ReviewDraftPick; s: LeagueState; share?: boolean; kind?: 'steal' | 'bust' }) {
  const teams = teamMap(s);
  return (
    <div class="sr-row">
      <Shot p={d.player} />
      <div class="sr-who">
        <span class="sr-name"><b>{d.player.name}</b>{share && <ShareButton slug={`${kind}-${Math.abs(d.player.id)}`} />}</span>
        <span class="muted small">pick {d.pick} (round {d.round}) by {teams.get(d.team)?.name}</span>
        <span class="small">drafted <b>{d.player.pos}{d.posPick}</b> → finished <b>{d.finish ? `${d.player.pos}${d.finish}` : '–'}</b><span class="muted"> · {pts(d.total)} pts{d.espnRank ? ` · ESPN preseason #${d.espnRank}` : ''}</span></span>
      </div>
      <div class="sr-end"><Por v={d.vsSlot} big /><Grade g={gradeOf(d.vsSlot, 4)} /></div>
    </div>
  );
}

/** Share slugs for the trades, numbered like the build does (server/src/share.ts tradeSlug). */
function tradeSlugs(trades: ReviewTrade[]) {
  const seen = new Map<string, number>();
  return trades.map((t) => {
    const base = `trade-${t.week}-${t.sides.map((x) => x.team).join('-')}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n > 1 ? `${base}-${n}` : base;
  });
}

type Rp = SeasonReview['rostered'][number];
const FLEXABLE = new Set(['RB', 'WR', 'TE']);
/** The best starting lineup's rest-of-season points (ESPN's projection) from a set of players. */
function bestLineup(players: Rp[], slots: Record<string, number>) {
  const left = [...players].sort((a, b) => b.ros - a.ros);
  const start: Rp[] = [];
  for (const [pos, n] of Object.entries(slots)) {
    if (pos === 'FLEX') continue;
    for (let k = 0; k < n; k++) { const i = left.findIndex((p) => p.pos === pos); if (i >= 0) start.push(...left.splice(i, 1)); }
  }
  for (let k = 0; k < (slots.FLEX ?? 0); k++) { const i = left.findIndex((p) => FLEXABLE.has(p.pos)); if (i >= 0) start.push(...left.splice(i, 1)); }
  return { pts: start.reduce((a, p) => a + p.ros, 0), start };
}

function Calculator({ r, s, init }: { r: SeasonReview; s: LeagueState; init: string[] }) {
  const teams = teamMap(s);
  const ids = [...new Set(r.rostered.map((p) => p.team))].sort((a, b) => (teams.get(a)?.name ?? '').localeCompare(teams.get(b)?.name ?? ''));
  // A shared link carries the trade: #/season/calc/<team>-<team>/<player,player...>.
  const [ia, ib] = (init[0] ?? '').split('-').map(Number);
  const [ta, setTa] = useState(ids.includes(ia) ? ia : ids[0]);
  const [tb, setTb] = useState(ids.includes(ib) && ib !== ia ? ib : ids.find((x) => x !== (ids.includes(ia) ? ia : ids[0])) ?? ids[1]);
  const [pick, setPick] = useState<Set<number>>(() => new Set((init[1] ?? '').split(',').map(Number).filter((x) => Number.isInteger(x) && x !== 0)));
  const hash = `#/season/calc/${ta}-${tb}/${[...pick].join(',')}`;
  useEffect(() => { if (location.hash !== hash) history.replaceState(null, '', hash); }, [hash]);
  const toggle = (id: number) => { const n = new Set(pick); n.has(id) ? n.delete(id) : n.add(id); setPick(n); };
  const ORDER = ['QB', 'RB', 'WR', 'TE', 'K', 'D/ST'];
  const roster = (t: number) => r.rostered.filter((p) => p.team === t).sort((a, b) => ORDER.indexOf(a.pos) - ORDER.indexOf(b.pos) || b.ros - a.ros);
  const A = roster(ta), B = roster(tb);
  const outA = A.filter((p) => pick.has(p.id)), outB = B.filter((p) => pick.has(p.id));
  const ready = outA.length > 0 && outB.length > 0 && ta !== tb;
  const side = (mine: Rp[], out: Rp[], inn: Rp[]) => {
    const before = bestLineup(mine, r.lineup), after = bestLineup([...mine.filter((p) => !out.includes(p)), ...inn], r.lineup);
    return { before: before.pts, after: after.pts, gain: after.pts - before.pts, starts: inn.filter((p) => after.start.includes(p)) };
  };
  const sa = side(A, outA, outB), sb = side(B, outB, outA);
  const wk = Math.max(1, r.weeksLeft);
  const choose = (setter: (v: number) => void) => (e: Event) => { setter(Number((e.currentTarget as HTMLSelectElement).value)); setPick(new Set()); };
  const Col = ({ t, list, other, set }: { t: number; list: Rp[]; other: number; set: (v: number) => void }) => (
    <div class="sr-side">
      <select class="sr-select" value={t} onChange={choose(set)}>{ids.filter((x) => x !== other).map((x) => <option key={x} value={x}>{teams.get(x)?.name}</option>)}</select>
      <div class="muted small">sends</div>
      {list.map((p) => (
        <label key={p.id} class={`sr-pick ${pick.has(p.id) ? 'on' : ''}`}>
          <input type="checkbox" checked={pick.has(p.id)} onChange={() => toggle(p.id)} />
          <span class="sr-pos">{p.pos}</span>
          <span class="sr-pname">{p.name}{p.inj ? <span class="down small"> {p.inj.replace('_', ' ').toLowerCase()}</span> : null}</span>
          <span class="muted small sr-ros" title="ESPN rest-of-season projection">{pts(p.ros)}</span>
        </label>
      ))}
    </div>
  );
  return (
    <Section title="Trade calculator" sub={`Pick players on both sides. It rebuilds each team's best starting lineup with ESPN's rest-of-season projections (${r.weeksLeft} weeks left, byes included) and grades the trade by how much it changes each team's lineup, so a backup QB adds nothing unless he'd start.`}>
      <div class="card">
        <div class="sr-sides sr-calc">
          <Col t={ta} list={A} other={tb} set={setTa} />
          <Col t={tb} list={B} other={ta} set={setTb} />
        </div>
      </div>
      {ready ? (
        <div class="card sr-verdict">
          <div class="sr-share-row"><ShareButton slug="calc" hash={hash} label="Share this trade" /></div>
          {[[ta, sa, outB] as const, [tb, sb, outA] as const].map(([t, x, got]) => (
            <div key={t} class="sr-vrow">
              <div class="sr-team"><TeamLogo team={teams.get(t)} size={26} /><b>{teams.get(t)?.name}</b></div>
              <div class="small">gets {got.map((p) => p.name).join(', ')}{x.starts.length ? <span class="muted"> · would start {x.starts.map((p) => p.name).join(', ')}</span> : <span class="muted"> · nobody would start</span>}</div>
              <div class="small muted">lineup {pts(x.before)} → {pts(x.after)} rest-of-season pts</div>
              <div class="sr-end"><Por v={x.gain} big /><Grade g={gradeOf(x.gain / wk, 0.125)} /></div>
            </div>
          ))}
          <p class="muted small">{Math.abs(sa.gain - sb.gain) < 2 ? 'About even for both lineups.' : `Better for ${teams.get(sa.gain > sb.gain ? ta : tb)?.name}, by ${pts(Math.abs(sa.gain - sb.gain))} rest-of-season points.`} A grade of B- or better means the team comes out ahead.</p>
        </div>
      ) : <div class="card muted small">Check at least one player on each side.</div>}
    </Section>
  );
}

/** A team's short label: its ESPN abbreviation, or its initials when the abbreviation is only symbols or emoji. */
const shortName = (t?: { abbrev?: string; name?: string }) =>
  /[A-Za-z0-9]/.test(t?.abbrev ?? '') ? t!.abbrev! : (t?.name ?? '?').split(/\s+/).map((w) => w[0] ?? '').join('').slice(0, 4).toUpperCase();

function StartSitTab({ s }: { s: LeagueState }) {
  const [d, setD] = useState<StartSit | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    fetch(dataUrl('startsit.json', s.updatedAt)).then((r) => (r.ok ? r.json() : null)).then((x) => alive && setD(x)).catch(() => alive && setD(null));
    return () => { alive = false; };
  }, [s.updatedAt]);
  const teams = teamMap(s);
  if (d === undefined) return <div class="muted">Loading…</div>;
  if (!d) return <Section title="Start/sit accuracy"><div class="card muted">Not ready yet. It's built with the next refresh.</div></Section>;
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const weeks = [...new Set(d.teams.flatMap((t) => t.byWeek.map((w) => w[0])))].sort((a, b) => a - b);
  return (
    <>
      <Section title="Start/sit accuracy" sub={`Each week's score against the best lineup the same roster could have started, with hindsight (weeks 1-${d.through}). Like Sleeper's lineup efficiency. "Lineup losses" are games the best lineup would have won.`}>
        <div class="share-head sr-share-row"><ShareButton slug="startsit" label="Share" /></div>
        <div class="card table-wrap">
          <table class="table ss-table">
            <thead><tr><th>Team</th><th class="num">Accuracy</th><th class="num sr-hide-sm">Left on bench</th><th class="num sr-hide-sm">Perfect weeks</th><th class="num"><span class="sr-hide-sm">Lineup </span>losses</th><th class="num">Grade</th></tr></thead>
            <tbody>
              {d.teams.map((t, k) => (
                <tr key={t.team}>
                  <td><span class="sr-team"><TeamLogo team={teams.get(t.team)} size={24} /><a href={`#/team/${t.team}`}>{teams.get(t.team)?.name ?? `Team ${t.team}`}</a></span></td>
                  <td class="num"><b>{pct(t.pct)}</b></td>
                  <td class="num sr-hide-sm">{pts(t.optimal - t.points)}</td>
                  <td class="num sr-hide-sm">{t.perfect}</td>
                  <td class="num">{t.costly ? <span class="sr-por down">{t.costly}</span> : '0'}</td>
                  <td class="num"><Grade g={curved(d.teams.findIndex((x) => x.pct === t.pct), d.teams.length)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
      <Section title="Week by week" sub="Each square is one week: brighter green is closer to the best lineup. Tap or hover a square for the numbers.">
        <div class="ss-legend small muted" aria-hidden="true">
          <span>under 80%</span>{[0, 1, 2, 3, 4, 5].map((l) => <span key={l} class={`ss-cell l${l}`} />)}<span>perfect</span>
          <span class="ss-cell l3 costly" /><span>lost, but the best lineup would have won</span>
        </div>
        <div class="card ss-grid-wrap">
          <div class="ss-grid" style={{ '--wk': String(weeks.length) } as any}>
            <span />{weeks.map((w) => <span key={w} class="ss-wk muted small">{w}</span>)}
            {d.teams.map((t) => [
              <span key={`n${t.team}`} class="ss-name small"><TeamLogo team={teams.get(t.team)} size={18} />{shortName(teams.get(t.team))}</span>,
              ...weeks.map((w) => {
                const x = t.byWeek.find((b) => b[0] === w);
                if (!x) return <span key={`${t.team}-${w}`} class="ss-cell empty" />;
                const e = x[2] > 0 ? x[1] / x[2] : 1;
                const lv = e >= 0.995 ? 5 : e >= 0.95 ? 4 : e >= 0.9 ? 3 : e >= 0.85 ? 2 : e >= 0.8 ? 1 : 0;
                const label = `${shortName(teams.get(t.team))} week ${w}: ${pts(x[1])} of ${pts(x[2])} possible (${pct(e)})${x[3] === 2 ? ', the best lineup would have won' : ''}`;
                return <span key={`${t.team}-${w}`} class={`ss-cell l${lv}${x[3] === 2 ? ' costly' : ''}`} role="img" aria-label={label} title={`Week ${w}: ${pts(x[1])} of ${pts(x[2])} possible (${pct(e)})${x[3] === 2 ? ', the best lineup would have won' : ''}`} />;
              }),
            ])}
          </div>
        </div>
      </Section>
      {d.calls.length > 0 && (
        <Section title="Costliest calls" sub="The bench player who would have helped most, who started instead, and how many points the swap would have added.">
          <div class="card">
            {d.calls.map((c, k) => (
              <div key={k} class="sr-row">
                {c.benched && <Shot p={{ id: c.benched.id, name: c.benched.name, pos: c.benched.pos, pro: 0 }} />}
                <div class="sr-who">
                  <span class="sr-name"><b>{c.benched?.name ?? 'Bench'}</b>{k === 0 && <ShareButton slug="startsit-worst" />}</span>
                  <span class="muted small">Week {c.week} · {teams.get(c.teamId)?.name} · {pts(c.benched?.points ?? 0)} on the bench{c.started ? `, ${c.started.name} started for ${pts(c.started.points)}` : ''}</span>
                  <span class="small"><span class="muted">{pts(c.left)} pts left on the bench that week</span>{c.costly && <b class="ss-lost"> · cost the game</b>}</span>
                </div>
                <div class="sr-end ss-cost"><span class="sr-por down big">−{pts(Math.max(0, (c.benched?.points ?? 0) - (c.started?.points ?? 0)))}</span><span class="muted small">swap</span></div>
              </div>
            ))}
          </div>
        </Section>
      )}
    </>
  );
}

export function Season({ s, tab, rest = [] }: { s: LeagueState; tab?: string; rest?: string[] }) {
  const r = useReview(s.season, s.updatedAt);
  const t: Tab = (TABS.find(([k]) => k === tab)?.[0]) ?? 'office';
  const teams = teamMap(s);
  if (r === undefined) return <div class="muted">Loading…</div>;
  if (!r) return <Section title="Season review"><div class="card muted">The season review isn't ready yet. It's built with the next refresh.</div></Section>;
  const repl = Object.entries(r.replacement).map(([k, v]) => `${k} ${pts(v)}`).join(', ');
  const pick = [...r.pickups].sort((a, b) => b.por - a.por);
  const draft = [...r.draft].sort((a, b) => b.vsSlot - a.vsSlot);
  const byTeam = [...new Set(r.draft.map((d) => d.team))].map((team) => {
    const mine = r.draft.filter((d) => d.team === team).sort((a, b) => b.vsSlot - a.vsSlot);
    return { team, sum: mine.reduce((a, d) => a + d.vsSlot, 0), best: mine[0], worst: mine[mine.length - 1] };
  }).sort((a, b) => b.sum - a.sum);
  return (
    <>
      <Section title="Season review" sub={`Every trade, pickup and draft pick, through week ${r.through}. "Points added" is what a player scored in a starting lineup above a replacement-level starter at his position, per game: ${repl}. Like EPA for fantasy moves.`}>
        <div class="tabs sr-tabs">
          {TABS.map(([k, label]) => <button key={k} class={k === t ? 'active' : ''} onClick={() => { location.hash = `#/season/${k}`; }}>{label}</button>)}
        </div>
      </Section>
      {t === 'office' && <Office r={r} s={s} />}
      {t === 'trades' && (
        <Section title={`Trades (${r.trades.length})`} sub={r.trades.every((x) => x.exact) ? "Each side's points added by what it got, from the trade on. A player flipped again before playing a game for the team counts as zero." : "Each side's points added by what it got, from the trade on. Read from week-to-week rosters: deals in the same week that share a team are shown together."}>
          <div class="sr-list">{tradeSlugs(r.trades).map((slug, k) => [r.trades[k], slug] as const).reverse().map(([x, slug]) => <TradeCard key={slug} t={x} s={s} through={r.through} slug={slug} />)}</div>
        </Section>
      )}
      {t === 'calc' && <Calculator r={r} s={s} init={rest} />}
      {t === 'startsit' && <StartSitTab s={s} />}
      {t === 'pickups' && (
        <>
          <Section title="Best pickups" sub="Waiver and free-agent adds, by points added in the lineup while on the team.">
            <div class="card">{pick.slice(0, 12).map((p, k) => <PickupRow key={k} p={p} s={s} share={k < 8} />)}</div>
          </Section>
          <Section title="Pickups that hurt" sub="Adds whose starts came in under a replacement-level starter.">
            <div class="card">{pick.slice(-5).reverse().filter((p) => p.por < 0).map((p, k) => <PickupRow key={k} p={p} s={s} share />)}</div>
          </Section>
        </>
      )}
      {t === 'draft' && (
        <>
          <Section title="Steals" sub="Points over replacement for the season, against what the player who finished at that draft slot (same position) scored. Drafted RB28 and finished RB2 is a steal.">
            <div class="card">{draft.slice(0, 10).map((d, k) => <DraftRow key={d.pick} d={d} s={s} share={k < 5} />)}</div>
          </Section>
          <Section title="Busts" sub="The other end: injuries count, because a missed game is a game of replacement-level points.">
            <div class="card">{draft.slice(-10).reverse().map((d, k) => <DraftRow key={d.pick} d={d} s={s} share={k < 5} kind="bust" />)}</div>
          </Section>
          <Section title="Undrafted gems" sub="The best players nobody drafted, and who has them now.">
            <div class="card">
              {r.gems.map((g) => (
                <div class="sr-row" key={g.player.id}>
                  <Shot p={g.player} />
                  <div class="sr-who"><b>{g.player.name}</b><span class="muted small">{g.player.pos}{g.finish ?? ''} · {pts(g.total)} pts · {g.team ? `now on ${teams.get(g.team)?.name}` : 'a free agent'}</span></div>
                  <Por v={g.por} big />
                </div>
              ))}
            </div>
          </Section>
          <Section title="Draft grades" sub="Each team's picks added up against their draft slots.">
            <div class="card table-wrap">
              <table class="table">
                <thead><tr><th>Team</th><th>Best pick</th><th class="sr-hide-sm">Worst pick</th><th class="num">Vs slot</th><th class="num">Grade</th></tr></thead>
                <tbody>
                  {byTeam.map((x, k) => (
                    <tr key={x.team}>
                      <td><span class="sr-team"><TeamLogo team={teams.get(x.team)} size={22} /><b>{teams.get(x.team)?.name}</b></span></td>
                      <td class="small">{x.best?.player.name} <Por v={x.best?.vsSlot ?? 0} /></td>
                      <td class="small sr-hide-sm">{x.worst?.player.name} <Por v={x.worst?.vsSlot ?? 0} /></td>
                      <td class="num"><Por v={x.sum} big /></td>
                      <td class="num"><Grade g={curved(k, byTeam.length)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        </>
      )}
    </>
  );
}
