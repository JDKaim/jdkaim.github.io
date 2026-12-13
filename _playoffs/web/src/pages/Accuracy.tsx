import { useEffect, useState } from 'preact/hooks';
import { Section, TeamLogo } from '../components';
import { dataUrl, pct, playerHref, pts, teamMap, weekLabel, type LeagueState } from '../lib';
import type { ScoreRow, ScoreWeek, Scorecard } from '../../../server/src/types';

function useScorecard(updatedAt: number) {
  const [data, setData] = useState<Scorecard | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    fetch(dataUrl('scorecard.json', updatedAt)).then((r) => (r.ok ? r.json() : null)).then((x) => alive && setData(x)).catch(() => alive && setData(null));
    return () => { alive = false; };
  }, [updatedAt]);
  return data;
}

/** Two numbers where lower is better, the winner highlighted. */
function Duel({ ours, espn, unit = 'pts', digits = 2 }: { ours: number; espn: number; unit?: string; digits?: number }) {
  const win = ours < espn - 1e-9 ? 'ours' : espn < ours - 1e-9 ? 'espn' : '';
  return (
    <div class="duel">
      <div class={win === 'ours' ? 'win' : ''}><span class="stat ours">{ours.toFixed(digits)}</span><span class="muted small">ours{unit ? ` (${unit})` : ''}</span></div>
      <div class={win === 'espn' ? 'win' : ''}><span class="stat">{espn.toFixed(digits)}</span><span class="muted small">ESPN{unit ? ` (${unit})` : ''}</span></div>
    </div>
  );
}

function Rows({ list, s }: { list: ScoreRow[]; s: LeagueState }) {
  const teams = teamMap(s);
  return (
    <div class="sc-rows">
      {list.map((r) => (
        <div class="sc-row" key={r.id}>
          <div class="sc-who"><a class="pl-link" href={playerHref(r.id)}><b>{r.name}</b></a><span class="muted small"> {r.pos} · {teams.get(r.teamId)?.name}</span></div>
          <div class="sc-nums small"><span>scored <b>{pts(r.pts)}</b></span><span class="ours">ours {pts(r.ours)}</span><span class="muted">ESPN {pts(r.espn)}</span></div>
        </div>
      ))}
    </div>
  );
}

function Week({ w, s }: { w: ScoreWeek; s: LeagueState }) {
  return (
    <Section title={`Week ${w.sp}${w.complete ? '' : ' (so far)'}`} sub={`${w.n} players${w.complete ? '' : ' whose games are over'}. Average miss, in fantasy points: lower is better.`}>
      <div class="card">
        <Duel ours={w.maeOurs} espn={w.maeEspn} />
        <p class="muted small">Ours was closer for <b>{pct(w.closer)}</b> of players.</p>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Position</th><th class="num">Players</th><th class="num">Ours</th><th class="num">ESPN</th></tr></thead>
            <tbody>
              {w.byPos.map((p) => (
                <tr key={p.pos}><td>{p.pos}</td><td class="num">{p.n}</td><td class={`num ${p.ours < p.espn ? 'best' : ''}`}>{p.ours.toFixed(2)}</td><td class={`num ${p.espn < p.ours ? 'best' : ''}`}>{p.espn.toFixed(2)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <div class="grid-2 tight">
          {w.wins.length > 0 && <div><div class="root-label">Where ours was closest</div><Rows list={w.wins} s={s} /></div>}
          {w.losses.length > 0 && <div><div class="root-label">Where ESPN was closer</div><Rows list={w.losses} s={s} /></div>}
        </div>
      </div>
    </Section>
  );
}

export function Accuracy({ s }: { s: LeagueState }) {
  const sc = useScorecard(s.updatedAt);
  const teams = teamMap(s);
  return (
    <>
      <a class="back" href="#/">← Home</a>
      <div class="page-head">
        <h1>How accurate are we?</h1>
        <p class="lead muted">Our projections and odds against ESPN's, once the games are played. Each player's projections are frozen at his kickoff.</p>
        <div class="verdict"><b>Honest, about as sharp as ESPN.</b> Replaying weeks 1–13, favorites we gave 50–65% won 59% of the time (we said 57%), and favorites at 65–80% won 69% (we said 71%). Our odds error is 0.238, ESPN-style odds score 0.236 and a coin flip 0.250 (lower is better). Player projections run neck and neck with ESPN's, slightly better for QBs and defenses.</div>
      </div>

      {sc === undefined && <div class="loading"><div class="spinner" />Loading…</div>}
      {sc && sc.total && sc.weeks.length > 1 && (
        <Section title="Playoffs so far" sub={`${sc.total.n} player-games. Average miss in fantasy points: lower is better.`}>
          <div class="card">
            <Duel ours={sc.total.maeOurs} espn={sc.total.maeEspn} />
            <p class="muted small">Ours was closer for <b>{pct(sc.total.closer)}</b> of players.</p>
          </div>
        </Section>
      )}
      {sc && !sc.total && <p class="muted">The first numbers appear when this week's first games are final.</p>}

      {sc && sc.games.length > 0 && (
        <Section title="Game odds" sub="The winner's chance before the first kickoff, from our simulation and from ESPN's projections (a simple normal model).">
          <div class="card">
            {sc.brier && <><Duel ours={sc.brier.ours} espn={sc.brier.espn} unit="" digits={3} /><p class="muted small">Brier score over {sc.brier.n} games (lower is better; always saying 50% scores 0.250). With this few games, luck dominates.</p></>}
            <div class="sc-games">
              {sc.games.map((g) => {
                const w = g.homeWon ? g.homeId : g.awayId;
                const ours = g.homeWon ? g.ours : 1 - g.ours, espn = g.homeWon ? g.espn : 1 - g.espn;
                return (
                  <a class="sc-game" key={g.id} href={`#/game/${g.id}`}>
                    <TeamLogo team={teams.get(w)} size={26} />
                    <div class="sc-who"><b>{teams.get(w)?.name}</b> <span class="muted small">won · {g.label}, {weekLabel(g.matchupPeriod)}</span></div>
                    <div class="sc-nums small"><span class="ours">ours {pct(ours)}</span><span class="muted">ESPN {pct(espn)}</span></div>
                  </a>
                );
              })}
            </div>
          </div>
        </Section>
      )}

      {sc && [...sc.weeks].reverse().map((w) => <Week key={w.sp} w={w} s={s} />)}

      <Section title="Before the playoffs" sub="How the model was checked before any of this went live.">
        <div class="card prose">
          <p><b>Pregame.</b> Over Weeks 4–13 (1,599 player-games), ESPN's projections were the yardstick. Our only changes to them, a light betting-line adjustment and some recent form for QBs and defenses, helped those two positions slightly. Pregame, expect us to be about as good as ESPN, not better.</p>
          <p><b>Live.</b> Replaying Weeks 10–13 from play-by-play, our rest-of-game projections (time left, workload and the score) beat ESPN-style ones (points so far plus the unplayed share of the projection): an average miss of 4.36 vs 4.48 points at halftime and 2.99 vs 3.13 with a quarter left, and closer for 56% of players.</p>
        </div>
      </Section>
    </>
  );
}
