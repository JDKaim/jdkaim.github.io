import { Bar, LineChart, Section, SplitBar, TeamLogo, seedColor } from '../components';
import { american, pct, teamMap, type HistoryPoint, type LeagueState } from '../lib';
import type { PairingOdds } from '../../../server/src/types';

const ROUND_ORDER = ['qf', 'sf', 'fifth', 'final', 'third'];
const ROUND_TITLE: Record<string, string> = {
  qf: 'Quarterfinals · Week 14', sf: 'Semifinals · Week 15', fifth: '5th place game · Week 15',
  final: 'Championship · Weeks 16–17', third: '3rd place game · Weeks 16–17',
};

export function Odds({ s, history }: { s: LeagueState; history: HistoryPoint[] }) {
  const teams = teamMap(s);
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
        <h1>Title odds</h1>
        <p class="lead">Every number here comes from {s.sim.runs.toLocaleString()} simulated playoffs, re-run every five minutes with live scores.</p>
      </div>

      <Section title="Championship odds" sub="Rosters and player projections">
        <div class="odds-list">
          {playoff.map((o) => (
            <div class="odds-row" key={o.teamId}>
              <TeamLogo team={T(o.teamId)} size={36} />
              <div class="odds-main">
                <div class="odds-label"><span>{T(o.teamId).name}</span><b>{pct(o.title)}</b></div>
                <Bar value={o.title} color={seedColor(T(o.teamId))} />
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Title odds over time">
        <LineChart series={series} yMax={yMax} />
      </Section>

      <div class="grid-2 tight">
        <Section title="Title betting board" sub="Fair odds, no house cut">
          <div class="table-wrap"><table class="table">
            <thead><tr><th>Team</th><th class="num">Makes final</th><th class="num">Wins title</th></tr></thead>
            <tbody>
              {playoff.map((o) => (
                <tr key={o.teamId}>
                  <td><a class="team-cell team-link" href={`#/team/${o.teamId}`}><TeamLogo team={T(o.teamId)} size={22} /><span>{T(o.teamId).name}</span></a></td>
                  <td class="num"><b>{american(o.makeFinal)}</b><span class="muted sub">{pct(o.makeFinal)}</span></td>
                  <td class="num"><b>{american(o.title)}</b><span class="muted sub">{pct(o.title)}</span></td>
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
                    <td class="num" key={i} style={{ background: `rgba(51,140,237,${(p * 0.85).toFixed(3)})` }}>{p ? pct(p) : ''}</td>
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

      <Section title="Games that matter most" sub="100 = the whole title rides on the result. Measures how much the title odds shift between the two outcomes.">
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
                    <b>{p.leverage}</b>
                  </div>
                  <Bar value={(p.leverage ?? 0) / 100} />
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
          <p>Each team's score for a week is modeled from its best projected lineup using ESPN's player projections. Every position has its own spread, measured from how far this league's starters landed from their projections in Weeks 1–13 (QBs swing about ±12 points, kickers about ±5). Weeks that haven't started get extra uncertainty for injuries and lineup changes.</p>
          <p>During games, points already scored are locked in and only the unplayed share of each player's projection is still random, using the live NFL game clock. The bracket is then played out {s.sim.runs.toLocaleString()} times. Ties go to the higher seed.</p>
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
        <span class="pn r"><b>{teams.get(r)?.name}</b><span>{pct(1 - lp)}</span></span>
      </div>
      <SplitBar left={lp} />
      {p.chance < 0.999 && <div class="muted small">{pct(p.chance)} chance</div>}
    </div>
  );
}
