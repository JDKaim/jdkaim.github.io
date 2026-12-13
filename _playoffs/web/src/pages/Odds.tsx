import { Bar, LineChart, Section, ShareButton, SplitBar, TeamLogo, seedColor } from '../components';
import { american, pct, pctRest, teamMap, useFollow, type HistoryPoint, type LeagueState } from '../lib';
import type { PairingOdds } from '../../../server/src/types';

const ROUND_ORDER = ['qf', 'sf', 'fifth', 'final', 'third'];
const ROUND_TITLE: Record<string, string> = {
  qf: 'Quarterfinals · Week 14', sf: 'Semifinals · Week 15', fifth: '5th place game · Week 15',
  final: 'Championship · Weeks 16–17', third: '3rd place game · Weeks 16–17',
};

export function Odds({ s, history }: { s: LeagueState; history: HistoryPoint[] }) {
  const teams = teamMap(s);
  const you = useFollow();
  const playoff = [...s.sim.teams].filter((o) => teams.get(o.teamId)!.seed <= 6).sort((a, b) => b.title - a.title);
  const T = (id: number) => teams.get(id)!;
  const pairings = s.sim.pairings.filter((p) => ROUND_ORDER.includes(p.round));
  const byRound = ROUND_ORDER.map((r) => ({ r, list: pairings.filter((p) => p.round === r) })).filter((g) => g.list.length);

  const series = playoff.map((o) => ({
    name: T(o.teamId).name,
    color: seedColor(T(o.teamId)),
    points: history.map((h) => ({ t: h.t, v: h.title[o.teamId] ?? 0 })),
  }));
  const yMax = Math.min(1, Math.ceil((Math.max(0.1, ...series.flatMap((x) => x.points.map((p) => p.v))) + 0.05) * 10) / 10);

  return (
    <>
      <div class="page-head">
        <div class="share-head"><h1>Title race</h1><ShareButton slug="odds" /></div>
        <p class="lead">Every number here comes from {s.sim.runs.toLocaleString()} simulated playoffs, re-run every five minutes with live scores.</p>
      </div>

      <Section title="Championship odds" sub="Rosters and player projections">
        <div class="odds-list">
          {playoff.map((o) => (
            <div class="odds-row" key={o.teamId}>
              <TeamLogo team={T(o.teamId)} size={36} />
              <div class="odds-main">
                <div class="odds-label"><span class={o.teamId === you ? 'you' : ''}>{T(o.teamId).name}</span><b>{pct(o.title)}</b></div>
                <Bar value={o.title} color={o.teamId === you ? 'var(--you)' : 'var(--text)'} />
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Title odds over time">
        <LineChart series={series} yMax={yMax} windows={s.gameWindows} />
      </Section>

      <div class="grid-2 tight">
        <Section title="Title betting board" sub="Fair odds, no house cut. “$10 pays” is the total a winning $10 bet returns.">
          <div class="table-wrap"><table class="table">
            <thead><tr><th>Team</th><th class="num hide-sm">Makes final</th><th class="num">Wins title</th><th class="num">$10 pays</th></tr></thead>
            <tbody>
              {playoff.map((o) => (
                <tr key={o.teamId}>
                  <td><a class="team-cell team-link" href={`#/team/${o.teamId}`}><TeamLogo team={T(o.teamId)} size={22} /><span>{T(o.teamId).name}</span></a></td>
                  <td class="num hide-sm"><b>{american(o.makeFinal)}</b><span class="muted sub">{pct(o.makeFinal)}</span></td>
                  <td class="num"><b>{american(o.title)}</b><span class="muted sub">{pct(o.title)}</span></td>
                  <td class="num"><b>{o.title > 0 ? `$${Math.round(10 / o.title)}` : '–'}</b></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </Section>

        <Section title="Path to the title" sub="Title odds now, after their next win, and once in the final">
          <div class="table-wrap"><table class="table">
            <thead><tr><th>Team</th><th class="num">Now</th><th class="num">Win next</th><th class="num">In final</th></tr></thead>
            <tbody>
              {playoff.map((o) => (
                <tr key={o.teamId}>
                  <td><a class="team-cell team-link" href={`#/team/${o.teamId}`}><TeamLogo team={T(o.teamId)} size={22} /><span>{T(o.teamId).name}</span></a></td>
                  <td class="num"><b>{pct(o.title)}</b></td>
                  <td class="num">{o.title === 0 ? '–' : pct(o.winNext)}</td>
                  <td class="num">{o.title === 0 ? '–' : pct(o.inFinal)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </Section>
      </div>

      <Section title="Finish position" sub="Chance of each final placing, 1st through 6th">
        <div class="table-wrap">
          <table class="table heat">
            <thead><tr><th>Team</th>{['1st', '2nd', '3rd', '4th', '5th', '6th'].map((p) => <th class="num" key={p}>{p}</th>)}</tr></thead>
            <tbody>
              {playoff.map((o) => (
                <tr key={o.teamId}>
                  <td><a class="team-cell team-link" href={`#/team/${o.teamId}`}><TeamLogo team={T(o.teamId)} size={22} /><span>{T(o.teamId).name}</span></a></td>
                  {o.place.map((p, i) => (
                    <td class="num" key={i} style={{ background: `rgba(208,214,221,${(p * 0.55).toFixed(3)})` }}>{p ? pct(p) : ''}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Win odds, every title-path game" sub="Each possible pairing, with the chance it happens. 3rd place uses the same two-week format as the final.">
        {byRound.map(({ r, list }) => (
          <div key={r} class="round-group">
            <h3 class="subhead">{ROUND_TITLE[r]}</h3>
            {list.map((p) => <PairRow key={`${p.round}${p.aId}${p.bId}`} p={p} teams={teams} />)}
          </div>
        ))}
      </Section>

      <Section title="Championship opponents" sub="Who each team is likely to face, assuming they make the final">
        <div class="grid-3">
          {playoff.filter((o) => o.makeFinal > 0).map((o) => (
            <div class="card" key={o.teamId}>
              <div class="card-head"><TeamLogo team={T(o.teamId)} size={32} /><div><b>{T(o.teamId).name}</b><div class="muted small">{pct(o.makeFinal)} to make the final</div></div></div>
              <table class="table compact">
                <thead><tr><th>Opponent</th><th class="num">Face</th><th class="num">Beat</th></tr></thead>
                <tbody>
                  {o.finalOpponents.slice(0, 4).map((f) => (
                    <tr key={f.teamId}>
                      <td class="name-cell">{T(f.teamId).name}</td>
                      <td class="num">{pct(f.face)}</td>
                      <td class="num">{pct(f.beat)}<span class="muted sub">{american(f.beat)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Games that matter most" sub="How much the title race swings on each result. High: the winner's title odds jump a lot; Low: little changes either way.">
        {['qf', 'sf', 'final'].map((r) => {
          const list = pairings.filter((p) => p.round === r && p.leverage != null).sort((a, b) => (b.leverage ?? 0) - (a.leverage ?? 0));
          if (!list.length) return null;
          return (
            <div key={r} class="round-group">
              <h3 class="subhead">{ROUND_TITLE[r]}</h3>
              {(r === 'final' ? list.slice(0, 1) : list).map((p) => (
                <div class="lev-row" key={`${p.aId}-${p.bId}`}>
                  <div class="odds-label wrap">
                    <span>{r === 'final' ? 'Any pairing' : `${T(p.aId).name} v ${T(p.bId).name}`}</span>
                    <b>{(p.leverage ?? 0) >= 40 ? 'High' : (p.leverage ?? 0) >= 20 ? 'Medium' : 'Low'} <span class="muted small">{p.leverage}/100</span></b>
                  </div>
                  <Bar value={(p.leverage ?? 0) / 100} color={p.aId === you || p.bId === you ? 'var(--you)' : 'var(--text)'} />
                  {r !== 'final' && p.chance < 0.999 && <div class="muted small">{pct(p.chance)} chance this game happens</div>}
                  {r === 'final' && <div class="muted small">The title rides on it.</div>}
                </div>
              ))}
            </div>
          );
        })}
      </Section>

      <Section title="How this works">
        <div class="prose">
          <p><b>Every player, every game.</b> Each run simulates every rostered player's score individually. The starting point is ESPN's projection for that week. For Weeks 15–17, before ESPN publishes those, it's his rest-of-season average adjusted for how many points that week's opponent allows to his position.</p>
          <p><b>Real score shapes.</b> Misses are drawn from how far this league's 2,400 player-weeks actually landed from ESPN's projections this season, position by position. That keeps the true shape: a floor near zero, a long tail of boom weeks, and ESPN's slight tendency to over-project. Each player also gets his own volatility, from his week-to-week swings this season, blended with his position's norm.</p>
          <p><b>Game scripts.</b> Players in the same NFL game move together the way they did this season. A QB and his receivers rise and fall together (about +0.2 correlation). A D/ST suffers when the offense it faces booms (about −0.3). Two QBs in a shootout both do well (about +0.2). These links also apply when both fantasy teams have players in the same NFL game.</p>
          <p><b>Game environment.</b> Once sportsbooks post lines, each player's projection is nudged by how many points his NFL team is expected to score (a defense by how many it's expected to allow), capped at 15% either way.</p>
          <p><b>Who actually plays.</b> Questionable players suit up about 80% of the time, Doubtful about 25%, and anyone can get hurt in a future week. An injury in one simulated week carries into the next ones. When a starter sits, the manager slots in their best available backup, or picks up a replacement-level free agent if nobody on the roster fits. This week each manager's own lineup choices stand. In later weeks, everyone starts their best projected lineup.</p>
          <p><b>Live games.</b> Points already scored are locked in. Only the unplayed share of each player's projection is still random, sized to the time left on the NFL game clock, and ESPN's lineup locks are respected.</p>
          <p><b>Rules.</b> The bracket is fixed with no reseeding, the final is two weeks, and ties go to the higher seed. The consolation ladder is fixed, with winners moving up and losers moving down. The two worst records through Week 15 meet in the Toilet Bowl, with points for breaking ties. The whole postseason is played out {s.sim.runs.toLocaleString()} times, with the same random numbers each refresh, so the odds only move when something real changes.</p>
          <p><b>Does it work?</b> Replaying Weeks 1–13 with only pregame information, favorites the model gave 50–65% won 59% of the time (predicted 57%), and favorites at 65–80% won 69% (predicted 71%). Fantasy football is noisy. Even a well-calibrated model only calls about 6 in 10 weekly games right, so a 30% underdog wins about 3 times in 10.</p>
        </div>
      </Section>
    </>
  );
}

export function PairRow({ p, teams }: { p: PairingOdds; teams: Map<number, { name: string; id: number }> }) {
  // Put the favorite on the left.
  const flip = p.aWin < 0.5;
  const [l, r, lp] = flip ? [p.bId, p.aId, 1 - p.aWin] : [p.aId, p.bId, p.aWin];
  return (
    <div class="pair-row">
      <div class="pair-names">
        <span class="pn"><b>{teams.get(l)?.name}</b><span>{pct(lp)}</span></span>
        <span class="pn r"><b>{teams.get(r)?.name}</b><span>{pctRest(lp)}</span></span>
      </div>
      <SplitBar left={lp} />
      {p.chance < 0.999 && <div class="muted small">{pct(p.chance)} chance</div>}
    </div>
  );
}
