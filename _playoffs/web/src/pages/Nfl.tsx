// NFL games this week: which fantasy teams each player in a game helps or hurts.
import { Empty, Headshot, Section, TeamLogo } from '../components';
import { kickoff, pct, playerHref, teamMap, type LeagueState, type Team } from '../lib';
import type { NflGame, PlayerEffect, PlayerImpact, PlayerLine } from '../../../server/src/types';

const nflLogo = (abbrev: string) => `https://a.espncdn.com/i/teamlogos/nfl/500/${abbrev.toLowerCase()}.png`;
const signed = (x: number) => `${x > 0 ? '+' : '−'}${(Math.abs(x) * 100).toFixed(1)}%`;
/** Below this a difference is mostly simulation noise. */
const MIN = 0.01;
/** Helps or hurts: this week's matchup decides when it moves, else the season odds. */
const net = (e: PlayerEffect) => (e.win != null && Math.abs(e.win) >= MIN ? e.win : e.odds);
const stake = (p: PlayerImpact) => Math.max(0, ...p.effects.map((e) => Math.max(Math.abs(e.win ?? 0), Math.abs(e.odds))));

/** Lineup players in a game, biggest stakes first. */
function playersIn(s: LeagueState, g: NflGame) {
  return (s.sim.players ?? []).filter((p) => p.nfl === g.home || p.nfl === g.away).sort((a, b) => stake(b) - stake(a));
}

/** This week's player lines (points, projection, headshot) by player id. */
function lines(s: LeagueState) {
  const out = new Map<number, PlayerLine>();
  for (const m of s.matchups) for (const boxes of Object.values(m.boxes ?? {})) for (const b of boxes) {
    if (b.scoringPeriod !== s.currentScoringPeriod) continue;
    for (const p of [...b.starters, ...b.bench]) out.set(p.id, p);
  }
  return out;
}

/** The NFL game a player line belongs to this week, if any (for links from box scores). */
export function nflGameFor(s: LeagueState, p: PlayerLine, sp: number) {
  if (sp !== s.currentScoringPeriod) return null;
  return s.nflGames?.find((g) => g.home === p.proTeam || g.away === p.proTeam) ?? null;
}

function Score({ g }: { g: NflGame }) {
  const started = g.state === 'live' || g.state === 'final';
  const side = (abbrev: string, score: number | null, right?: boolean) => (
    <span class={`nfl-side${right ? ' right' : ''}`}>
      <img src={nflLogo(abbrev)} width={28} height={28} alt="" loading="lazy" />
      <b>{abbrev}</b>
      {started && score != null && <span class="nfl-score">{score}</span>}
    </span>
  );
  return <div class="nfl-score-row">{side(g.away, g.awayScore)}<span class="muted">@</span>{side(g.home, g.homeScore, true)}</div>;
}

function NflStatus({ g }: { g: NflGame }) {
  if (g.state === 'live') return <span class="pill live sm"><span class="dot" />{g.detail || 'Live'}</span>;
  if (g.state === 'final') return <span class="muted small">{g.detail || 'Final'}</span>;
  return <span class="muted small">{kickoff(g.kickoff)}</span>;
}

export function NflGames({ s }: { s: LeagueState }) {
  const teams = teamMap(s);
  const order = (g: { state: string }) => (g.state === 'live' ? 0 : g.state === 'final' ? 2 : 1);
  const games = [...(s.nflGames ?? [])].sort((a, b) => order(a) - order(b));
  if (!games.length || !s.sim.players) return <Empty>No NFL games with fantasy stakes right now. Check back once the next week's lineups are set.</Empty>;
  return (
    <>
      <div class="page-head">
        <span class="eyebrow">Week {s.currentScoringPeriod} · NFL</span>
        <h1>Which NFL games matter</h1>
        <p class="muted">Tap a game to see which fantasy teams each player in it helps or hurts.</p>
      </div>
      <div class="grid-3 nfl-grid">
        {games.map((g) => {
          const ps = playersIn(s, g);
          const top = ps[0];
          const swing = top ? Math.max(...top.effects.map((e) => Math.abs(e.win ?? 0))) : 0;
          return (
            <a class="card nfl-card" href={`#/nfl/${g.id}`} key={g.id}>
              <div class="nfl-card-top"><NflStatus g={g} /></div>
              <Score g={g} />
              <div class="muted small nfl-card-foot">
                {ps.length ? <>{ps.length} player{ps.length === 1 ? '' : 's'} in lineups{top && swing >= MIN ? <> · biggest: {top.name} ({teams.get(top.fantasyTeamId)?.name}), {Math.round(swing * 100)}% win-chance swing</> : null}</> : 'No one starts a player in this game'}
              </div>
            </a>
          );
        })}
      </div>
    </>
  );
}

function EffectRow({ e, team }: { e: PlayerEffect; team?: Team }) {
  const parts: string[] = [];
  if (e.win != null && Math.abs(e.win) >= MIN) parts.push(`${signed(e.win)} to win this week`);
  if (Math.abs(e.odds) >= MIN) parts.push(`${signed(e.odds)} ${e.kind === 'title' ? 'title odds' : 'to escape the Toilet Bowl'}`);
  if (!parts.length) return null;
  return (
    <a class="effect-row" href={team ? `#/team/${team.id}` : undefined}>
      <TeamLogo team={team} size={22} />
      <span class="effect-team">{team?.name ?? '?'}</span>
      <span class={`effect-val ${net(e) > 0 ? 'up' : 'down'}`}>{parts.join(' · ')}</span>
    </a>
  );
}

function PlayerCard({ p, line, teams }: { p: PlayerImpact; line?: PlayerLine; teams: Map<number, Team> }) {
  const shown = p.effects.filter((e) => Math.abs(e.win ?? 0) >= MIN || Math.abs(e.odds) >= MIN);
  const helps = shown.filter((e) => net(e) > 0).sort((a, b) => net(b) - net(a));
  const hurts = shown.filter((e) => net(e) < 0).sort((a, b) => net(a) - net(b));
  return (
    <div class="card nfl-player">
      <div class="nfl-player-head">
        {line ? <Headshot p={line} size={44} /> : <img class="root-shot" src={p.playerId < 0 ? nflLogo(p.nfl) : `https://a.espncdn.com/i/headshots/nfl/players/full/${p.playerId}.png`} width={44} height={44} alt="" loading="lazy" />}
        <div class="nfl-player-info">
          <div class="root-name"><a class="pl-link" href={playerHref(p.playerId)}>{p.name}</a></div>
          <div class="muted small">{p.pos} · {p.nfl} · starts for <a href={`#/team/${p.fantasyTeamId}`}>{teams.get(p.fantasyTeamId)?.name ?? '?'}</a>{p.share < 0.9 ? ` (${pct(p.share)} of the time)` : ''}</div>
        </div>
        {line && (
          <div class="nfl-player-pts">
            <b>{line.game.state === 'pre' ? line.projected.toFixed(1) : line.points.toFixed(1)}</b>
            <span class="muted small">{line.game.state === 'pre' ? 'ESPN proj' : `pts · ESPN ${line.projected.toFixed(1)}`}</span>
            {line.ours != null && <span class="small">proj {line.ours.toFixed(1)}</span>}
          </div>
        )}
      </div>
      {!helps.length && !hurts.length && <p class="muted small">His week barely moves anyone's odds.</p>}
      {helps.length > 0 && <div class="root-label">A big game helps</div>}
      {helps.map((e) => <EffectRow key={e.teamId} e={e} team={teams.get(e.teamId)} />)}
      {hurts.length > 0 && <div class="root-label">A big game hurts</div>}
      {hurts.map((e) => <EffectRow key={e.teamId} e={e} team={teams.get(e.teamId)} />)}
    </div>
  );
}

export function NflGamePage({ s, id }: { s: LeagueState; id: number }) {
  const teams = teamMap(s);
  const g = s.nflGames?.find((x) => x.id === id);
  if (!g) return <p class="muted">That NFL game isn't on this week. <a href="#/nfl">All NFL games</a></p>;
  const ps = playersIn(s, g);
  const byLine = lines(s);
  const name = (t: number) => teams.get(t)?.name ?? '?';

  // Fantasy matchups this week with players in this game.
  const matchups = s.matchups
    .filter((m) => m.matchupPeriod === s.currentMatchupPeriod && m.awayId != null && m.status !== 'final')
    .map((m) => ({ m, a: ps.filter((p) => p.fantasyTeamId === m.homeId), b: ps.filter((p) => p.fantasyTeamId === m.awayId) }))
    .filter((x) => x.a.length || x.b.length);

  // Each fantasy team's rooting card for this game.
  const cards = new Map<number, { up: { p: PlayerImpact; v: number }[]; down: { p: PlayerImpact; v: number }[] }>();
  for (const p of ps) for (const e of p.effects) {
    if (Math.abs(e.win ?? 0) < MIN && Math.abs(e.odds) < MIN) continue;
    const c = cards.get(e.teamId) ?? { up: [], down: [] };
    (net(e) > 0 ? c.up : c.down).push({ p, v: net(e) });
    cards.set(e.teamId, c);
  }
  const cardList = [...cards.entries()]
    .map(([teamId, c]) => ({ teamId, up: c.up.sort((x, y) => y.v - x.v), down: c.down.sort((x, y) => x.v - y.v), total: [...c.up, ...c.down].reduce((sum, x) => sum + Math.abs(x.v), 0) }))
    .sort((x, y) => y.total - x.total);

  const chip = (p: PlayerImpact) => <span class="nfl-chip" key={p.playerId}>{p.name} <span class="muted">{p.pos}</span></span>;
  return (
    <>
      <a class="back" href="#/nfl">← NFL games</a>
      <div class="game-hero nfl-hero">
        <div class="gh-top"><span class="eyebrow">Week {s.currentScoringPeriod} · NFL</span><NflStatus g={g} /></div>
        <Score g={g} />
      </div>

      {!ps.length && <Empty>No one in the league starts a player in this game.</Empty>}

      {matchups.length > 0 && (
        <Section title="Fantasy matchups riding on this game" sub="Players from this game in each lineup.">
          <div class="grid-2">
            {matchups.map(({ m, a, b }) => (
              <a class="card nfl-matchup" href={`#/game/${m.id}`} key={m.id}>
                <div class="muted small">{m.label}</div>
                {[[m.homeId, a, m.homeWinProb], [m.awayId!, b, m.homeWinProb == null ? null : 1 - m.homeWinProb]].map(([t, list, wp]) => (
                  <div class="nfl-matchup-side" key={t as number}>
                    <TeamLogo team={teams.get(t as number)} size={26} />
                    <div class="nfl-matchup-info">
                      <b>{name(t as number)}</b>{wp != null && <span class="muted small"> · {pct(wp as number)} to win</span>}
                      <div class="nfl-chips">{(list as PlayerImpact[]).length ? (list as PlayerImpact[]).map(chip) : <span class="muted small">No one in this game</span>}</div>
                    </div>
                  </div>
                ))}
              </a>
            ))}
          </div>
        </Section>
      )}

      {ps.length > 0 && (
        <Section title="Player by player" sub="How much each player beating his projection, instead of missing it, moves each fantasy team, across 60,000 simulated playoffs. Teammates and opponents of the same NFL game move together, so a player can matter to teams that don't roster him.">
          <div class="grid-2">
            {ps.map((p) => <PlayerCard key={p.playerId} p={p} line={byLine.get(p.playerId)} teams={teams} />)}
          </div>
        </Section>
      )}

      {cardList.length > 0 && (
        <Section title="Every team's rooting card" sub="Who each fantasy team wants to have a big game, and who it wants to flop.">
          <div class="card">
            <table class="table nfl-root-table">
              <thead><tr><th>Team</th><th>Root for</th><th>Root against</th></tr></thead>
              <tbody>
                {cardList.map((c) => (
                  <tr key={c.teamId}>
                    <td><a class="nfl-team-cell" href={`#/team/${c.teamId}`}><TeamLogo team={teams.get(c.teamId)} size={22} /><span>{name(c.teamId)}</span></a></td>
                    <td class="up">{c.up.map((x) => x.p.name).join(', ') || <span class="muted">—</span>}</td>
                    <td class="down">{c.down.map((x) => x.p.name).join(', ') || <span class="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </>
  );
}

