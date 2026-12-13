import { Bar, LineChart, MatchupCard, SERIES, Section, ShareButton, TeamLogo } from '../components';
import { american, shortName, useFollow, pct, pctRest, pts, teamMap, type HistoryPoint, type LeagueState, type Team } from '../lib';
import type { PairingOdds } from '../../../server/src/types';
import { PairRow } from './Odds';

export function Toilet({ s, history }: { s: LeagueState; history: HistoryPoint[] }) {
  const teams = teamMap(s);
  const you = useFollow();
  const T = (id: number) => teams.get(id)!;
  const ladder = [...s.teams].filter((t) => t.seed > 6).sort((a, b) => a.seed - b.seed);
  const odds = new Map(s.sim.teams.map((o) => [o.teamId, o]));
  const O = (id: number) => odds.get(id)!;
  const ranked = [...ladder].sort((a, b) => O(b.id).toiletLoser - O(a.id).toiletLoser);
  const current = s.matchups.filter((m) => (m.bracket === 'consolation' || m.bracket === 'toilet') && m.matchupPeriod === s.currentMatchupPeriod);
  const lev = s.sim.pairings
    .filter((p) => (p.round === 'ladder1' || p.round === 'ladder2') && p.leverage != null && p.chance > 0.05)
    .sort((a, b) => (b.leverage ?? 0) - (a.leverage ?? 0))
    .slice(0, 8);
  const rounds: { key: string; title: string }[] = [
    { key: 'ladder1', title: 'Consolation ladder · Week 14' },
    { key: 'ladder2', title: 'Consolation ladder · Week 15' },
    { key: 'toilet', title: 'Toilet Bowl · Weeks 16–17 (aggregate)' },
  ];

  // Records through the ladder so far (the Toilet Bowl uses Weeks 1-15).
  const rec = new Map(ladder.map((t) => [t.id, { w: 0, l: 0, pf: 0 }]));
  for (const g of s.regularSeason) {
    const h = rec.get(g.homeId), a = rec.get(g.awayId);
    if (h) { h.pf += g.homePoints; if (g.homePoints > g.awayPoints) h.w++; else if (g.homePoints < g.awayPoints) h.l++; }
    if (a) { a.pf += g.awayPoints; if (g.awayPoints > g.homePoints) a.w++; else if (g.awayPoints < g.homePoints) a.l++; }
  }
  for (const m of s.matchups) {
    if (m.bracket !== 'consolation' || m.matchupPeriod > 15 || m.status !== 'final' || m.awayId == null) continue;
    const h = rec.get(m.homeId), a = rec.get(m.awayId);
    if (!h || !a) continue;
    h.pf += m.homePoints; a.pf += m.awayPoints;
    if (m.winnerId === m.homeId) { h.w++; a.l++; } else if (m.winnerId === m.awayId) { a.w++; h.l++; }
  }
  // Best first, so the bottom two rows are the current Toilet Bowl spots.
  const standings = [...ladder].sort((a, b) => rec.get(b.id)!.w - rec.get(a.id)!.w || rec.get(b.id)!.pf - rec.get(a.id)!.pf);

  const series = ranked.slice(0, 5).map((t, i) => ({
    name: shortName(t),
    color: t.id === you ? 'var(--you)' : i === 0 ? 'var(--bad)' : ['#9EACB8', '#7D8C98', '#5F6E7A', '#4A5864'][Math.min(3, i - 1)],
    points: history.map((h) => ({ t: h.t, v: h.toilet[t.id] ?? 0 })),
  }));
  const fav = ranked[0];
  const Name = ({ id }: { id: number }) => (
    <a class="team-cell team-link" href={`#/team/${id}`}><TeamLogo team={T(id)} size={22} /><span>{T(id).name}</span></a>
  );

  return (
    <>
      <div class="share-head"><h1 class="page-title">{fav ? <>🚽 {shortName(fav)}: {pct(O(fav.id).toiletLoser)} to finish last</> : 'Toilet Bowl'}</h1><ShareButton slug="toilet" /></div>
      <p class="lead">After the two-week consolation ladder, the two worst records meet in a two-week, total-points Toilet Bowl. The loser takes the punishment.</p>
      <details class="more-box rules"><summary>How the ladder works</summary>
        <p class="muted">Weeks 14–15 are a fixed consolation ladder: winners move up, losers move down. Then the two worst records through Week 15 (points for breaks ties) meet in a two-week aggregate. Lowest combined score takes the punishment.</p>
      </details>
      <Section title="Chance of losing the Toilet Bowl" sub="And how this week's result moves it.">
        <div class="flat">
          {ranked.map((t, i) => {
            const o = O(t.id);
            const r = rec.get(t.id)!;
            return (
              <a class="rowl" href={`#/team/${t.id}`} key={t.id}>
                <span class="rank">{i + 1}</span>
                <span class="m">
                  <b class={t.id === you ? 'you' : ''}>{t.name}</b>
                  <span class={`meter ${i === 0 ? 'bad' : ''}`}><i style={{ width: `${(o.toiletLoser / Math.max(0.01, O(ranked[0].id).toiletLoser)) * 100}%` }} /></span>
                  <small>{o.toiletIfWinNext != null && o.toiletIfLoseNext != null ? <>win this week: {pct(o.toiletIfWinNext)} · lose: {pct(o.toiletIfLoseNext)}</> : `${r.w}-${r.l}`} · {pct(o.toiletBowl)} to land in it</small>
                </span>
                <span class="v num">{pct(o.toiletLoser)}</span>
              </a>
            );
          })}
        </div>
      </Section>
      <Section title="The ladder" sub="Week 14 results set the Week 15 games. The two worst records afterward go to the Toilet Bowl.">
        <LadderBracket s={s} teams={teams} />
      </Section>

      <Section title="Bottom-six standings" sub="Record and points scored so far (points break ties), with each team's chance of finishing dead last">
        <div class="table-wrap"><table class="table">
          <thead><tr><th>#</th><th>Team</th><th class="num">W-L</th><th class="num">Pts</th><th class="num">Worst record</th><th class="num">Toilet Bowl</th></tr></thead>
          <tbody>
            {standings.map((t, i) => (
              <tr key={t.id} class={i === standings.length - 3 ? 'cutline' : ''}>
                <td>{7 + i}</td>
                <td><Name id={t.id} /></td>
                <td class="num">{rec.get(t.id)!.w}-{rec.get(t.id)!.l}</td>
                <td class="num">{pts(rec.get(t.id)!.pf)}</td>
                <td class="num">{pct(O(t.id).worstRecord)}</td>
                <td class="num">{pct(O(t.id).toiletBowl)}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
        <p class="muted small">Dashed line: the current Toilet Bowl spots.</p>
      </Section>

      <Section title="Worst record watch" sub="Chance of finishing Week 15 with the league's worst record">
          <div class="odds-list">
            {[...ranked].sort((a, b) => O(b.id).worstRecord - O(a.id).worstRecord).map((t) => (
              <div class="odds-row" key={t.id}>
                <TeamLogo team={t} size={28} />
                <div class="odds-main">
                  <div class="odds-label"><span>{t.name}</span><b>{pct(O(t.id).worstRecord)}</b></div>
                  <Bar value={O(t.id).worstRecord} color="var(--toilet)" />
                </div>
              </div>
            ))}
          </div>
      </Section>
      <Section title="Toilet Bowl loss odds over time">
        <LineChart windows={s.gameWindows} series={series} yMax={Math.min(1, Math.ceil((Math.max(0.1, ...series.flatMap((x) => x.points.map((p) => p.v))) + 0.05) * 10) / 10)} />
      </Section>

      <Section title="More detail">
        <details class="more-box"><summary>Betting board</summary>
        <div>
          <div class="table-wrap"><table class="table">
            <thead><tr><th>Team</th><th class="num">Makes it</th><th class="num">Loses it</th></tr></thead>
            <tbody>
              {ranked.map((t) => (
                <tr key={t.id}>
                  <td><Name id={t.id} /></td>
                  <td class="num"><b>{american(O(t.id).toiletBowl)}</b><span class="muted sub">{pct(O(t.id).toiletBowl)}</span></td>
                  <td class="num"><b>{american(O(t.id).toiletLoser)}</b><span class="muted sub">{pct(O(t.id).toiletLoser)}</span></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>

        </details>
        <details class="more-box"><summary>Every possible ladder and Toilet Bowl game</summary>
      <div>
        {rounds.map(({ key, title }) => {
          const list = s.sim.pairings.filter((p) => p.round === key && p.chance >= 0.01);
          if (!list.length) return null;
          return (
            <div key={key} class="round-group">
              <h3 class="subhead toilet-sub">{title}</h3>
              {list.map((p) => <PairRow key={`${p.round}${p.aId}${p.bId}`} p={p} teams={teams} />)}
            </div>
          );
        })}
      </div>

        </details>
        <details class="more-box"><summary>Toilet Bowl opponents</summary>
      <div>
        <div class="grid-3">
          {ranked.filter((t) => O(t.id).toiletBowl >= 0.005).map((t) => {
            const o = O(t.id);
            return (
              <div class="card" key={t.id}>
                <div class="card-head"><TeamLogo team={t} size={32} /><div class="card-head-text"><b>{t.name}</b><div class="muted small">{pct(o.toiletBowl)} to make it · {pct(o.toiletIfIn)} to lose once in</div></div></div>
                <div class="table-wrap"><table class="table compact">
                  <thead><tr><th>Opponent</th><th class="num">Face</th><th class="num">Escape</th></tr></thead>
                  <tbody>
                    {o.toiletOpponents.filter((f) => f.face >= 0.01).slice(0, 4).map((f) => (
                      <tr key={f.teamId}>
                        <td class="opp-name">{T(f.teamId).name}</td>
                        <td class="num">{pct(f.face)}</td>
                        <td class="num">{pct(f.beat)} <span class="muted">({american(f.beat)})</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              </div>
            );
          })}
        </div>
      </div>

        </details>
        <details class="more-box"><summary>Ladder games that matter most</summary>
      <div>
        {lev.map((p) => (
          <div class="lev-row" key={`${p.round}-${p.aId}-${p.bId}`}>
            <div class="odds-label wrap"><span>{T(p.aId).name} v {T(p.bId).name} <span class="muted small">{p.round === 'ladder1' ? 'Week 14' : 'Week 15'}</span></span><b>{p.leverage}</b></div>
            <Bar value={(p.leverage ?? 0) / 100} color="var(--toilet)" />
            {p.chance < 0.999 && <div class="muted small">{pct(p.chance)} chance this game happens</div>}
          </div>
        ))}
        <div class="lev-row">
          <div class="odds-label wrap"><span>The Toilet Bowl itself <span class="muted small">Weeks 16–17</span></span><b>100</b></div>
          <Bar value={1} color="var(--toilet)" />
          <div class="muted small">The punishment rides on it.</div>
        </div>
      </div>
        </details>
      </Section>
    </>
  );
}

/** Fixed ladder: W(A) v W(B), L(A) v W(C), L(B) v L(C), then the Toilet Bowl. */
function LadderBracket({ s, teams }: { s: LeagueState; teams: Map<number, Team> }) {
  const T = (id: number) => teams.get(id);
  const wk1 = s.matchups
    .filter((m) => m.bracket === 'consolation' && m.matchupPeriod === 14 && m.awayId != null)
    .sort((a, b) => Math.min(T(a.homeId)!.seed, T(a.awayId!)!.seed) - Math.min(T(b.homeId)!.seed, T(b.awayId!)!.seed));
  if (wk1.length !== 3) return <p class="muted small">The ladder appears once ESPN posts the consolation games.</p>;
  const gameOf = new Map<number, number>();
  wk1.forEach((m, i) => { gameOf.set(m.homeId, i); gameOf.set(m.awayId!, i); });
  const slots = [
    { title: 'Week 15 · Top rung', sub: 'Week 14 winners of games 1 and 2', from: [0, 1] },
    { title: 'Week 15 · Middle rung', sub: 'Game 1 loser v game 3 winner', from: [0, 2] },
    { title: 'Week 15 · Bottom rung', sub: 'Losers of games 2 and 3', from: [1, 2] },
  ];
  const wk2 = s.sim.pairings.filter((p) => p.round === 'ladder2');
  const inSlot = (p: PairingOdds, from: number[]) => {
    const g = [gameOf.get(p.aId), gameOf.get(p.bId)].sort();
    return g[0] === from[0] && g[1] === from[1];
  };
  const tb = s.sim.pairings.filter((p) => p.round === 'toilet').slice(0, 4);

  const Slot = ({ id, val, won, lost }: { id: number; val?: string; won?: boolean; lost?: boolean }) => (
    <a class={`bk-slot ${won ? 'won' : ''} ${lost ? 'lost' : ''}`} href={`#/team/${id}`}>
      <TeamLogo team={T(id)} size={26} />
      <span class="bk-name"><small>{T(id)?.seed}</small> {T(id)?.name}</span>
      <span class="bk-val">{val}</span>
    </a>
  );
  const PairLine = ({ p }: { p: PairingOdds }) => (
    <div class="bk-opp ladder-pair">
      <span class="lp-names">{T(p.aId)?.name} <span class="muted">v</span> {T(p.bId)?.name}</span>
      <span class="muted">{pct(p.chance)}</span>
    </div>
  );

  return (
    <div class="bracket">
      <div class="bk-col">
        <div class="bk-round">Week 14</div>
        {wk1.map((m, i) => {
          const live = m.status !== 'upcoming';
          const hp = m.homeWinProb;
          return (
            <a class="bk-game" key={m.id} href={`#/game/${m.id}`}>
              <div class="bk-title">Game {i + 1}{m.status === 'live' && <span class="pill live sm"><span class="dot" />Live</span>}</div>
              <Slot id={m.homeId} val={live ? pts(m.homePoints) : hp != null ? pct(hp) : ''} won={m.winnerId === m.homeId} lost={m.winnerId === m.awayId} />
              <Slot id={m.awayId!} val={live ? pts(m.awayPoints) : hp != null ? pctRest(hp) : ''} won={m.winnerId === m.awayId} lost={m.winnerId === m.homeId} />
            </a>
          );
        })}
      </div>
      <div class="bk-col">
        <div class="bk-round">Week 15</div>
        {slots.map((sl) => {
          const list = wk2.filter((p) => inSlot(p, sl.from)).sort((a, b) => b.chance - a.chance);
          const settled = list.find((p) => p.chance >= 0.999);
          return (
            <div class="bk-game" key={sl.title}>
              <div class="bk-title">{sl.title}</div>
              {settled ? (
                <>
                  <Slot id={settled.aId} val={pct(settled.aWin)} />
                  <Slot id={settled.bId} val={pctRest(settled.aWin)} />
                </>
              ) : (
                <div class="bk-opps">{list.slice(0, 4).map((p) => <PairLine key={`${p.aId}-${p.bId}`} p={p} />)}</div>
              )}
              <div class="bk-foot muted small">{sl.sub}</div>
            </div>
          );
        })}
      </div>
      <div class="bk-col">
        <div class="bk-round">Toilet Bowl · Wks 16–17</div>
        <div class="bk-game toilet">
          <div class="bk-title">🚽 Most likely pairings</div>
          <div class="bk-opps">{tb.map((p) => <PairLine key={`${p.aId}-${p.bId}`} p={p} />)}</div>
        </div>
      </div>
    </div>
  );
}
