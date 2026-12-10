import { Section, TeamLogo } from '../components';
import { pct, playerHref, pts, teamMap, type LeagueState } from '../lib';
import type { LineupMove, LineupMovePlayer } from '../../../server/src/types';

const signedPct = (x: number) => `${x >= 0 ? '+' : '−'}${(Math.abs(x) * 100).toFixed(1)}%`;
const signedPts = (x: number) => `${x >= 0 ? '+' : '−'}${pts(Math.abs(x))}`;

function Who({ p }: { p: LineupMovePlayer }) {
  return (
    <span class="lh-who">
      <a class="pl-link" href={playerHref(p.id)}><b>{p.name}</b></a>
      <span class="muted small"> {p.pos} · <span class="ours">ours {pts(p.ours)}</span>{p.espn != null && <> · ESPN {pts(p.espn)}</>}</span>
    </span>
  );
}

function Move({ m }: { m: LineupMove }) {
  return (
    <div class="lh-move">
      <div class="lh-swap">
        <div><span class="lh-tag in" title="Start" aria-label="Start">▲</span><Who p={m.in} /></div>
        <div>{m.out ? <><span class="lh-tag out" title="Sit" aria-label="Sit">▼</span><Who p={m.out} /></> : <span class="muted small">in an empty slot</span>}</div>
      </div>
      <div class="lh-gain">
        <b class={m.win >= 0 ? 'up' : 'down'}>{signedPct(m.win)}</b>
        <span class="muted small">{signedPts(m.pts)} pts</span>
      </div>
    </div>
  );
}

/**
 * Start/sit helper: the swaps (bench for starter) that raise a team's chance of winning this week's matchup, measured
 * on the same simulated weeks for every lineup so small differences are real.
 */
export function LineupHelper({ s, teamId, matchupId, title }: { s: LeagueState; teamId: number; matchupId?: string; title?: string }) {
  const teams = teamMap(s);
  const a = (s.lineups ?? []).find((x) => x.teamId === teamId && (!matchupId || x.matchupId === matchupId));
  const team = teams.get(teamId);
  if (!a || !team) return null;
  const opp = teams.get(a.oppId);
  const close = a.options.filter((o) => !a.moves.some((m) => m.in.id === o.in.id && m.out?.id === o.out?.id)).slice(0, 3);
  return (
    <Section title={title ?? `${team.name} lineup check`}>
      <div class="card lineup-helper">
        <div class="card-head"><TeamLogo team={team} size={28} /><b class="card-head-text">{team.name}</b></div>
        {a.moves.length ? (
          <>
            <p class="lh-sum">Best lineup: <b>{pct(a.best, 1)}</b> to beat {opp?.name ?? 'their opponent'}, up from {pct(a.win, 1)} as set.</p>
            {a.moves.map((m, i) => <Move key={i} m={m} />)}
          </>
        ) : (
          <p class="lh-sum">The lineup as set is already the best we found: <b>{pct(a.win)}</b> to beat {opp?.name ?? 'their opponent'}.</p>
        )}
        {close.length > 0 && (
          <>
            <div class="root-label">{a.moves.length ? 'Other swaps tried' : 'Closest alternatives'}</div>
            {close.map((m, i) => <Move key={i} m={m} />)}
          </>
        )}
        <p class="muted small lh-note">
          Every lineup is played out in the same 12,000 simulated weeks, using our projections, against {opp?.name ?? 'the opponent'}'s lineup as set (assuming they replace anyone ruled out).
          {a.locked > 0 && ` ${a.locked} starter${a.locked === 1 ? ' is' : 's are'} already locked.`}
        </p>
      </div>
    </Section>
  );
}
