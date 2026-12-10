// Share cards: a small page per shareable thing (a matchup, a trade, a big game) whose link preview is a picture of
// that thing, drawn the same dependency-free way as the site's main preview (og.ts). Each page sends people on to
// the right view of the app.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Canvas, H, W, hex, load, png, type RGB } from './og.js';
import type { LeagueState, PlayerLine, SeasonReview } from './types.js';

export interface Row { label: string; value?: string; sub?: string; color?: string; grade?: string; bar?: number }
export interface CardSpec { kicker: string; headline?: string; rows: Row[]; foot: string }
export interface Share { slug: string; route: string; title: string; desc: string; card: CardSpec }

/** Bumped when the card drawing changes, so cached pictures are drawn again. */
const CARD_V = 1;
const SLUG = /^[a-z0-9-]{1,80}$/;

const WHITE: RGB = [240, 243, 248], MUTED: RGB = [139, 150, 168];
const GOOD = '#3ccf91', BAD = '#ff7a7b', GOLD = '#f2b84b', BLUE = '#5aa9ff';
const GRADE_COLOR: Record<string, string> = { A: '#2fd05a', B: '#5fb0ff', C: '#f2b84b', D: '#f0894a', F: '#ff7a7b', I: '#8b96a8' };

const GRADES = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D', 'F'];
const CUTS = [40, 25, 15, 8, 3, -3, -8, -15, -25, -40];
/** Same letter grades as the season page (web/src/pages/Season.tsx). */
export const gradeOf = (v: number, unit = 1) => GRADES[CUTS.findIndex((c) => v >= c * unit)] ?? 'F';
const signed = (v: number) => `${v > 0.05 ? '+' : v < -0.05 ? '−' : ''}${Math.abs(v).toFixed(1)}`;

export function renderCard(spec: CardSpec, webDir: string): Buffer {
  const { bg, fonts } = load(webDir);
  const c = new Canvas(bg);
  // Paint over the main preview's footer line with the plain background just above it, then write our own.
  for (let y = 566; y < 620; y++) c.px.copy(c.px, y * W * 4, 556 * W * 4, 557 * W * 4);
  c.text(fonts.small, spec.foot, 64, 578, MUTED, { max: W - 128 });
  c.text(fonts.small, spec.kicker, 64, 100, MUTED, { max: W - 220 });
  // The block (headline, then rows) sits in the middle of the space between the kicker and the footer.
  const top = 150, bottom = 540;
  const head = spec.headline ? 92 : 0;
  const each = Math.min(spec.rows.length <= 2 ? 120 : 104, Math.floor((bottom - top - head) / Math.max(1, spec.rows.length)));
  const used = head + each * spec.rows.length - (spec.rows.some((x) => x.sub || x.bar != null) ? 6 : 40);
  let y = Math.round(top + Math.max(0, (bottom - top - used) / 2));
  if (spec.headline) { c.text(fonts.big, spec.headline, 64, y - 6, WHITE, { max: W - 128 }); y += head; }
  for (const r of spec.rows) {
    const col = hex(r.color ?? '#5aa9ff');
    let right = W - 64;
    if (r.grade) {
      const g = r.grade, gc = hex(GRADE_COLOR[g[0]] ?? '#8b96a8');
      const gw = Math.max(64, c.width(fonts.pct, g) + 28);
      c.rect(right - gw, y - 4, gw, 52, gc, 0.16, 10);
      c.text(fonts.pct, g, right - 14, y + 2, gc, { right: true });
      right -= gw + 20;
    }
    if (r.value) { c.text(fonts.pct, r.value, right, y, col, { right: true }); right -= c.width(fonts.pct, r.value) + 28; }
    c.rect(64, y + 8, 10, 30, col, 1, 3);
    c.text(fonts.name, r.label, 92, y, WHITE, { max: right - 92 });
    if (r.sub && each >= 84) c.text(fonts.small, r.sub, 92, y + 50, MUTED, { max: W - 64 - 92 });
    else if (r.bar != null && each >= 74) {
      c.rect(92, y + 54, W - 64 - 92, 10, [255, 255, 255], 0.07, 5);
      c.rect(92, y + 54, Math.max(10, (W - 64 - 92) * Math.max(0, Math.min(1, r.bar))), 10, col, 0.9, 5);
    }
    y += each;
  }
  return png(c.px);
}

const name = (s: LeagueState, id: number | null | undefined) => s.teams.find((t) => t.id === id)?.name ?? '?';
const week = (sp: number) => (sp <= 14 ? `Week ${sp}` : `Week ${sp}`);

/** Everything worth sharing right now. */
export function buildShares(s: LeagueState, review: SeasonReview | null, recaps: any[]): Share[] {
  const out: Share[] = [];
  /** Runs one card's builder; a bad item is skipped instead of costing every share page. */
  const safe = (f: () => void) => { try { f(); } catch (e) { console.warn('share card skipped:', (e as Error).message); } };
  const site = 'jdkaim.com/playoffs';

  // Playoff matchups with a box score: the score (or the odds before kickoff).
  for (const m of s.matchups) safe(() => {
    if (m.awayId == null || !m.boxes || m.isEstimated) return;
    const hp = m.homeWinProb ?? 0.5;
    const started = m.status !== 'upcoming';
    const lead = m.homePoints >= m.awayPoints ? m.homeId : m.awayId;
    const rows: Row[] = [m.homeId, m.awayId].map((t, i) => ({
      label: name(s, t), color: i ? BLUE : GOLD,
      value: started ? (i ? m.awayPoints : m.homePoints).toFixed(1) : `${i ? 100 - Math.round(hp * 100) : Math.round(hp * 100)}%`,
      bar: m.status === 'final' ? (m.winnerId === t ? 1 : 0.02) : i ? 1 - hp : hp,
    }));
    const kick = `${m.label}  ·  ${m.status === 'final' ? 'final' : m.status === 'live' ? `live  ·  ${name(s, hp >= 0.5 ? m.homeId : m.awayId)} ${Math.round(Math.max(hp, 1 - hp) * 100)}% to win` : 'win chances'}`;
    const title = m.status === 'final' ? `${name(s, m.winnerId)} beat ${name(s, m.winnerId === m.homeId ? m.awayId : m.homeId)}`
      : started ? `${name(s, lead)} leads ${name(s, lead === m.homeId ? m.awayId : m.homeId)}` : `${name(s, m.homeId)} vs ${name(s, m.awayId)}`;
    out.push({ slug: `game-${m.id}`, route: `#/game/${m.id}`, title, desc: `${m.label}: ${name(s, m.homeId)} ${m.homePoints.toFixed(1)}, ${name(s, m.awayId)} ${m.awayPoints.toFixed(1)}.`, card: { kicker: kick, headline: m.status === 'upcoming' ? undefined : title, rows, foot: `${site}  ·  live scores and odds` } });
  });

  // Big games this week: any rostered player with 20+ points.
  const seen = new Set<number>();
  for (const m of s.matchups) for (const [t, boxes] of Object.entries(m.boxes ?? {})) for (const b of boxes) {
    if (b.scoringPeriod !== s.currentScoringPeriod) continue;
    for (const p of [...b.starters, ...b.bench] as PlayerLine[]) {
      if (p.points < 20 || seen.has(p.id)) continue;
      seen.add(p.id);
      const x = p.projected > 0 ? p.points / p.projected : 0;
      out.push({
        slug: `player-${p.id}`, route: `#/player/${p.id}`, title: `${p.name}: ${p.points.toFixed(1)} fantasy points`,
        desc: `${p.pos} for ${name(s, Number(t))}, ${week(b.scoringPeriod)}.`,
        card: {
          kicker: `${week(b.scoringPeriod)}  ·  ${p.pos}, ${p.proTeam}${p.opponent ? ` ${p.opponent}` : ''}`, headline: p.name,
          rows: [
            { label: 'Fantasy points', value: p.points.toFixed(1), color: GOOD, sub: p.starter ? `started for ${name(s, Number(t))}` : `on ${name(s, Number(t))}'s bench` },
            { label: 'ESPN projected', value: p.projected.toFixed(1), color: BLUE, sub: x >= 1.5 ? `${x.toFixed(1)}x his projection` : p.game.state === 'final' ? 'final' : 'game still going' },
          ],
          foot: `${site}  ·  every play of his game`,
        },
      });
    }
  }

  // Weekly recaps: the high score, blowout and upset, and each game's result.
  for (const r of recaps) safe(() => {
    if (!r?.complete || !Array.isArray(r.games)) return;
    const g = (id: string) => r.games.find((x: any) => x.id === id);
    const res = (x: any) => (x.homePoints >= x.awayPoints ? [x.homeId, x.awayId, x.homePoints, x.awayPoints] : [x.awayId, x.homeId, x.awayPoints, x.homePoints]);
    const rows: Row[] = [];
    if (r.high) rows.push({ label: `High score: ${name(s, r.high.teamId)}`, value: Number(r.high.points).toFixed(1), color: GOOD });
    const blow = g(r.blowout);
    if (blow) { const [w, l, a, b] = res(blow); rows.push({ label: `Blowout: ${name(s, w)} over ${name(s, l)}`, value: `+${(a - b).toFixed(1)}`, color: GOLD }); }
    if (r.upset) rows.push({ label: `Upset: ${name(s, r.upset.winnerId)} over ${name(s, r.upset.loserId)}`, value: `${Math.round(r.upset.pre * 100)}%`, color: BLUE });
    const mvp = r.mvps?.[0];
    if (mvp) rows.push({ label: `MVP: ${mvp.player.name}`, value: Number(mvp.player.points).toFixed(1), color: '#c792ea' });
    out.push({ slug: `recap-${r.week}`, route: `#/recap/${r.week}`, title: `Week ${r.week} recap`, desc: rows.map((x) => `${x.label} (${x.value})`).join('. '), card: { kicker: `Week ${r.week} recap`, rows, foot: `${site}  ·  weekly recaps` } });
    for (const x of r.games) {
      if (x.awayId == null) continue;
      const [w, l, a, b] = res(x);
      const pre = x.homeId === w ? x.homePre : 1 - x.homePre;
      out.push({
        slug: `result-${x.id}`, route: `#/recap/${r.week}`, title: `${name(s, w)} beat ${name(s, l)}, ${a.toFixed(1)} to ${b.toFixed(1)}`, desc: `${x.label}.`,
        card: {
          headline: `${name(s, w)} won by ${(a - b).toFixed(1)}`,
          kicker: `${x.label}  ·  final${pre != null && pre < 0.4 ? `  ·  upset (${Math.round(pre * 100)}% before kickoff)` : ''}`,
          rows: [{ label: name(s, w), value: a.toFixed(1), color: GOOD, sub: 'winner' }, { label: name(s, l), value: b.toFixed(1), color: BAD, sub: `lost by ${(a - b).toFixed(1)}` }],
          foot: `${site}  ·  weekly recaps`,
        },
      });
    }
  });

  if (review) {
    // Trades, graded for each side.
    const through = review.through;
    const tradeSlugs = new Map<string, number>();
    for (const t of review.trades) safe(() => {
      if (!t.sides.length || t.sides.some((x) => !Number.isFinite(x.team))) return;
      const early = t.week > through || t.sides.every((x) => x.got.every((g) => g.starts === 0));
      const net = (x: (typeof t.sides)[number]) => x.por - t.sides.filter((o) => o !== x).reduce((a, o) => a + o.por, 0) / Math.max(1, t.sides.length - 1);
      const best = [...t.sides].sort((a, b) => b.por - a.por)[0];
      const rows: Row[] = t.sides.map((x) => ({
        label: name(s, x.team), value: signed(x.por), color: early ? BLUE : x === best ? GOOD : BAD, grade: early ? 'INC' : gradeOf(net(x)),
        sub: `got ${x.got.map((g) => g.player.name).join(', ') || 'nobody who stayed'}`,
      }));
      out.push({
        slug: tradeSlug(t, tradeSlugs), route: '#/season/trades',
        title: early ? `Trade: ${t.sides.map((x) => name(s, x.team)).join(' and ')}` : `Trade grades: ${t.sides.map((x) => `${name(s, x.team)} ${gradeOf(net(x))}`).join(', ')}`,
        desc: t.sides.map((x) => `${name(s, x.team)} got ${x.got.map((g) => g.player.name).join(', ')}`).join('; '),
        card: { kicker: `Trade before week ${t.week}  ·  points added in the lineup since`, headline: early ? 'Too soon to tell' : `${name(s, best.team)} won the trade`, rows, foot: `${site}  ·  every trade, graded` },
      });
    });
    // The best pickups.
    for (const p of [...review.pickups].sort((a, b) => b.por - a.por).slice(0, 8)) {
      out.push({
        slug: `pickup-${p.player.id}-${p.team}`, route: '#/season/pickups', title: `${p.player.name}: ${name(s, p.team)}'s pickup, graded ${gradeOf(p.por)}`,
        desc: `${p.kind} add in week ${p.week}, ${signed(p.por)} points added.`,
        card: {
          kicker: `Best pickups  ·  ${p.kind} add, week ${p.week}${p.droppedBy ? `  ·  dropped by ${name(s, p.droppedBy)}` : ''}`, headline: p.player.name,
          rows: [{ label: name(s, p.team), value: signed(p.por), color: GOOD, grade: gradeOf(p.por), sub: `started ${p.starts} of ${p.weeks} weeks for ${p.pts.toFixed(1)} pts` }],
          foot: `${site}  ·  points added above a replacement starter`,
        },
      });
    }
    // Draft steals.
    for (const d of [...review.draft].sort((a, b) => b.vsSlot - a.vsSlot).slice(0, 5)) {
      out.push({
        slug: `steal-${d.player.id}`, route: '#/season/draft', title: `Draft steal: ${d.player.name} (${name(s, d.team)})`,
        desc: `Drafted ${d.player.pos}${d.posPick} at pick ${d.pick}, finished ${d.player.pos}${d.finish}.`,
        card: {
          kicker: `Draft steals  ·  pick ${d.pick}, round ${d.round}`, headline: d.player.name,
          rows: [{ label: `Drafted ${d.player.pos}${d.posPick}, finished ${d.player.pos}${d.finish ?? '?'}`, value: signed(d.vsSlot), color: GOOD, grade: gradeOf(d.vsSlot, 4), sub: `by ${name(s, d.team)}  ·  ${d.total.toFixed(1)} pts` }],
          foot: `${site}  ·  draft vs finish`,
        },
      });
    }
    // Front office rankings.
    const rows = [...review.teams].map((t) => ({ t, v: t.draft + t.pickups + t.trades })).sort((a, b) => b.v - a.v);
    if (rows.length) safe(() => {
    const CURVE = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'F'];
    out.push({
      slug: 'office', route: '#/season/office', title: 'Front office rankings', desc: rows.slice(0, 3).map((x) => name(s, x.t.team)).join(', ') + ' lead the league.',
      card: {
        kicker: 'Front office rankings  ·  draft + pickups + trades', foot: `${site}  ·  points added above a replacement starter`,
        rows: rows.slice(0, 4).map((x, k) => ({ label: name(s, x.t.team), value: signed(x.v), color: [GOLD, BLUE, GOOD, '#c792ea'][k], grade: CURVE[Math.floor((k / rows.length) * CURVE.length)], bar: x.v / Math.max(1, rows[0].v) })),
      },
    });
    });
  }
  return out;
}

/** A trade's share slug: week and teams, with a counter when the same teams trade twice in a week (the season page
 *  numbers them the same way, in the same order). */
export function tradeSlug(t: { week: number; sides: { team: number }[] }, seen: Map<string, number>) {
  const base = `trade-${t.week}-${t.sides.map((x) => x.team).join('-')}`;
  const n = (seen.get(base) ?? 0) + 1;
  seen.set(base, n);
  return n > 1 ? `${base}-${n}` : base;
}

const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Writes each share page (outDir/s/<slug>.html) and its picture (outDir/data/share/<slug>-<hash>.png). Pictures are
 * kept in cacheDir by content hash, so only cards that changed are drawn again.
 */
export function writeShares(shares: Share[], outDir: string, cacheDir: string, base: string, webDir: string, csp: string) {
  mkdirSync(join(outDir, 's'), { recursive: true });
  mkdirSync(join(outDir, 'data', 'share'), { recursive: true });
  mkdirSync(cacheDir, { recursive: true });
  let drawn = 0;
  const index: Record<string, string> = {};
  for (const sh of shares) {
    if (!SLUG.test(sh.slug) || !sh.route.startsWith('#/')) continue;
    const h = createHash('sha1').update(`${CARD_V}:${JSON.stringify(sh.card)}`).digest('hex').slice(0, 10);
    const img = `${sh.slug}-${h}.png`;
    const cached = join(cacheDir, img);
    if (!existsSync(cached)) { writeFileSync(cached, renderCard(sh.card, webDir)); drawn++; }
    copyFileSync(cached, join(outDir, 'data', 'share', img));
    const url = `${base}/s/${sh.slug}.html`;
    writeFileSync(join(outDir, 's', `${sh.slug}.html`), `<!doctype html>
<html lang="en"><head><meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<title>${esc(sh.title)} · Lunch Lads Playoffs</title>
<meta name="description" content="${esc(sh.desc)}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Lunch Lads Playoffs" />
<meta property="og:title" content="${esc(sh.title)}" />
<meta property="og:description" content="${esc(sh.desc)}" />
<meta property="og:url" content="${esc(url)}" />
<meta property="og:image" content="${esc(`${base}/data/share/${img}`)}" />
<meta property="og:image:width" content="${W}" />
<meta property="og:image:height" content="${H}" />
<meta name="twitter:card" content="summary_large_image" />
<meta http-equiv="refresh" content="0; url=../${esc(sh.route)}" />
<meta name="color-scheme" content="dark light" />
</head><body>
<p><a href="../${esc(sh.route)}">${esc(sh.title)}</a></p>
</body></html>
`);
    index[sh.slug] = sh.route;
  }
  writeFileSync(join(outDir, 'data', 'share.json'), JSON.stringify(index));
  // Drop pictures no card uses any more (old scores, old grades).
  const keep = new Set(readdirSync(join(outDir, 'data', 'share')));
  for (const f of readdirSync(cacheDir)) if (!keep.has(f)) rmSync(join(cacheDir, f), { force: true });
  return drawn;
}
