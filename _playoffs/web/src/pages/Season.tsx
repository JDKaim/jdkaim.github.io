import { useEffect, useState } from 'preact/hooks';
import { Section, TeamLogo } from '../components';
import { dataUrl, pts, teamMap, type LeagueState } from '../lib';
import type { ReviewDraftPick, ReviewPickup, ReviewPlayer, ReviewTrade, SeasonReview } from '../../../server/src/types';

type Tab = 'office' | 'trades' | 'pickups' | 'draft';
const TABS: [Tab, string][] = [['office', 'Front office'], ['trades', 'Trades'], ['pickups', 'Pickups'], ['draft', 'Draft']];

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

function Shot({ p }: { p: ReviewPlayer }) {
  const [broken, setBroken] = useState(false);
  return (
    <span class="sr-shot">
      {p.id > 0 && !broken ? <img src={`https://a.espncdn.com/i/headshots/nfl/players/full/${p.id}.png`} width={40} height={40} alt="" loading="lazy" onError={() => setBroken(true)} />
        : <span>{p.pos === 'D/ST' ? 'DST' : p.name.split(' ').map((w) => w[0]).join('').slice(0, 2)}</span>}
    </span>
  );
}

function Office({ r, s }: { r: SeasonReview; s: LeagueState }) {
  const teams = teamMap(s);
  const rows = [...r.teams].map((t) => ({ ...t, total: t.draft + t.pickups + t.trades })).sort((a, b) => b.total - a.total);
  return (
    <Section title="Front office rankings" sub="Points each team's moves added to its starting lineups, above a replacement-level starter. Draft counts drafted players while they stayed on the team; trades are what came in minus what the other side got.">
      <div class="card table-wrap">
        <table class="table">
          <thead><tr><th>Team</th><th class="num">Draft</th><th class="num">Pickups</th><th class="num">Trades</th><th class="num">Total</th></tr></thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.team}>
                <td><span class="sr-team"><TeamLogo team={teams.get(t.team)} size={22} /><b>{teams.get(t.team)?.name ?? `Team ${t.team}`}</b></span></td>
                <td class="num"><Por v={t.draft} /></td>
                <td class="num"><Por v={t.pickups} /><span class="muted small"> ({t.moves})</span></td>
                <td class="num"><Por v={t.trades} /></td>
                <td class="num"><Por v={t.total} big /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function TradeCard({ t, s, through }: { t: ReviewTrade; s: LeagueState; through: number }) {
  const teams = teamMap(s);
  const best = Math.max(...t.sides.map((x) => x.por));
  const second = [...t.sides.map((x) => x.por)].sort((a, b) => b - a)[1] ?? 0;
  const winner = t.week > through ? null : t.sides.find((x) => x.por === best && best - second >= 1);
  return (
    <div class="card sr-trade">
      <div class="sr-trade-head">
        <b>Before week {t.week}{t.sides.length > 2 ? ` · ${t.sides.length} teams` : ''}</b>
        <span class="muted small">{t.week > through ? 'too soon to tell' : winner ? <>won by <b>{teams.get(winner.team)?.name}</b>, {pts(best - second)} pts</> : 'about even so far'}</span>
      </div>
      <div class="sr-sides" style={{ gridTemplateColumns: `repeat(${Math.min(3, t.sides.length)}, minmax(0, 1fr))` }}>
        {t.sides.map((x) => (
          <div key={x.team} class={`sr-side ${winner?.team === x.team ? 'win' : ''}`}>
            <div class="sr-team"><TeamLogo team={teams.get(x.team)} size={24} /><b>{teams.get(x.team)?.name}</b></div>
            <div class="muted small">got</div>
            {x.got.length ? x.got.map((g) => (
              <div class="sr-got" key={g.player.id}>
                <Shot p={g.player} />
                <div class="sr-who"><b>{g.player.name}</b><span class="muted small">{g.player.pos} · started {g.starts} of {g.weeks} wk{g.until ? `, gone after wk ${g.until}` : ''}</span></div>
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

function PickupRow({ p, s }: { p: ReviewPickup; s: LeagueState }) {
  const teams = teamMap(s);
  return (
    <div class="sr-row">
      <Shot p={p.player} />
      <div class="sr-who">
        <b>{p.player.name}</b>
        <span class="muted small">{p.player.pos} · {teams.get(p.team)?.name} · {p.kind} add, week {p.week}{p.droppedBy ? ` · dropped by ${teams.get(p.droppedBy)?.name}` : ''}</span>
        <span class="muted small">started {p.starts} of {p.weeks} weeks for {pts(p.pts)} pts{p.until ? ` · let go after week ${p.until}` : ''}</span>
      </div>
      <Por v={p.por} big />
    </div>
  );
}

function DraftRow({ d, s }: { d: ReviewDraftPick; s: LeagueState }) {
  const teams = teamMap(s);
  return (
    <div class="sr-row">
      <Shot p={d.player} />
      <div class="sr-who">
        <b>{d.player.name}</b>
        <span class="muted small">pick {d.pick} (round {d.round}) by {teams.get(d.team)?.name}</span>
        <span class="small">drafted <b>{d.player.pos}{d.posPick}</b> → finished <b>{d.finish ? `${d.player.pos}${d.finish}` : '–'}</b><span class="muted"> · {pts(d.total)} pts{d.espnRank ? ` · ESPN preseason #${d.espnRank}` : ''}</span></span>
      </div>
      <Por v={d.vsSlot} big />
    </div>
  );
}

export function Season({ s, tab }: { s: LeagueState; tab?: string }) {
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
          <div class="sr-list">{[...r.trades].reverse().map((x, k) => <TradeCard key={k} t={x} s={s} through={r.through} />)}</div>
        </Section>
      )}
      {t === 'pickups' && (
        <>
          <Section title="Best pickups" sub="Waiver and free-agent adds, by points added in the lineup while on the team.">
            <div class="card">{pick.slice(0, 12).map((p, k) => <PickupRow key={k} p={p} s={s} />)}</div>
          </Section>
          <Section title="Pickups that hurt" sub="Adds whose starts came in under a replacement-level starter.">
            <div class="card">{pick.slice(-5).reverse().filter((p) => p.por < 0).map((p, k) => <PickupRow key={k} p={p} s={s} />)}</div>
          </Section>
        </>
      )}
      {t === 'draft' && (
        <>
          <Section title="Steals" sub="Points over replacement for the season, against what the player who finished at that draft slot (same position) scored. Drafted RB28 and finished RB2 is a steal.">
            <div class="card">{draft.slice(0, 10).map((d) => <DraftRow key={d.pick} d={d} s={s} />)}</div>
          </Section>
          <Section title="Busts" sub="The other end: injuries count, because a missed game is a game of replacement-level points.">
            <div class="card">{draft.slice(-10).reverse().map((d) => <DraftRow key={d.pick} d={d} s={s} />)}</div>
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
                <thead><tr><th>Team</th><th>Best pick</th><th class="sr-hide-sm">Worst pick</th><th class="num">Vs slot</th></tr></thead>
                <tbody>
                  {byTeam.map((x) => (
                    <tr key={x.team}>
                      <td><span class="sr-team"><TeamLogo team={teams.get(x.team)} size={22} /><b>{teams.get(x.team)?.name}</b></span></td>
                      <td class="small">{x.best?.player.name} <Por v={x.best?.vsSlot ?? 0} /></td>
                      <td class="small sr-hide-sm">{x.worst?.player.name} <Por v={x.worst?.vsSlot ?? 0} /></td>
                      <td class="num"><Por v={x.sum} big /></td>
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
