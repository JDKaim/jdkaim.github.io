// Share cards: a small page per shareable thing (a matchup, a trade, a big game) whose link preview is a picture of
// that thing, drawn the same dependency-free way as the site's main preview (og.ts), with player headshots, NFL logos
// and team logos (img.ts). Each page sends people on to the right view of the app.
import type { StartSit } from './startsit.js';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Canvas, H, W, circle, hex, load, picture, png, type RGB } from './og.js';
import { loadImg, prefetch, pruneImgs, refKey, type ImgRef } from './img.js';
import type { GamePlay, HistoryPoint, LeagueState, PlayerLine, SeasonReview } from './types.js';

/** Bumped when the card drawing changes, so cached pictures are drawn again. */
const CARD_V = 3;
const SLUG = /^[a-z0-9-]{1,80}$/;

export interface Stat { label: string; value: string; color?: string }
export interface Row { label: string; value?: string; sub?: string; color?: string; grade?: string; bar?: number; icon?: ImgRef | null }
export interface Side { icon: ImgRef; name: string; value: string; sub?: string; color?: string; won?: boolean }
export interface TradeSide { icon: ImgRef; name: string; grade: string; value: string; color: string; heads: ImgRef[]; names: string }
export type Card = { kicker: string; foot: string; headline?: string } & (
  | { layout: 'rows'; rows: Row[] }
  | { layout: 'player'; head: ImgRef | null; badge?: ImgRef; name: string; line: string; stats: Stat[]; grade?: string; note?: string }
  | { layout: 'versus'; sides: [Side, Side]; mid: string }
  | { layout: 'trade'; sides: TradeSide[] }
);
export interface Share { slug: string; route: string; title: string; desc: string; card: Card }

const MUTED: RGB = [139, 150, 168], DISC: RGB = [27, 34, 48];
const WHITE = '#f0f3f8', GRAY = '#8b96a8', GOOD = '#3ccf91', BAD = '#ff7a7b', GOLD = '#f2b84b', BLUE = '#5aa9ff', PURPLE = '#c792ea', OURS = '#b3a6ff';
const ROW_COLORS = [GOLD, BLUE, GOOD, PURPLE];
const GRADE_COLOR: Record<string, string> = { A: '#2fd05a', B: '#5fb0ff', C: '#f2b84b', D: '#f0894a', F: '#ff7a7b', I: GRAY };

const GRADES = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D', 'F'];
const CUTS = [40, 25, 15, 8, 3, -3, -8, -15, -25, -40];
/** Same letter grades as the season page (web/src/pages/Season.tsx). */
export const gradeOf = (v: number, unit = 1) => GRADES[CUTS.findIndex((c) => v >= c * unit)] ?? 'F';
const CURVE = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'F'];
const curved = (k: number, n: number) => CURVE[Math.min(CURVE.length - 1, Math.floor((k / Math.max(1, n)) * CURVE.length))];
const signed = (v: number) => `${v > 0.05 ? '+' : v < -0.05 ? '−' : ''}${Math.abs(v).toFixed(1)}`;
const pc = (x: number) => (x >= 0.995 ? '>99%' : x > 0 && x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`);

// ---- Drawing ----

interface Ctx { c: Canvas; fonts: ReturnType<typeof load>['fonts']; pic: (r: ImgRef) => ReturnType<typeof loadImg> }

/** A round picture, or initials on a disc when there's none. */
function avatar(x: Ctx, r: ImgRef | null | undefined, left: number, top: number, size: number, initials: string, opts: { focusY?: number; ring?: string } = {}) {
  const cx = left + size / 2, cy = top + size / 2;
  if (opts.ring) circle(x.c, cx, cy, size / 2 + 4, hex(opts.ring));
  circle(x.c, cx, cy, size / 2, DISC);
  const img = r ? x.pic(r) : null;
  if (r?.kind === 'team' && r.abbr) initials = r.abbr;
  if (img) picture(x.c, img, left, top, size, { focusY: opts.focusY });
  else if (initials) {
    const f = size >= 120 ? x.fonts.big : size >= 70 ? x.fonts.name : x.fonts.small;
    const t = r?.kind === 'team' && r.abbr ? r.abbr.slice(0, size >= 70 ? 4 : 3) : initials.split(/\s+/).map((w) => w[0] ?? '').join('').slice(0, 2).toUpperCase() || '?';
    x.c.text(f, t, cx, Math.round(cy - f.h / 2), MUTED, { center: true });
  }
}

function gradeBadge(x: Ctx, g: string, right: number, top: number, min = 64) {
  const gc = hex(GRADE_COLOR[g[0]] ?? GRAY);
  const gw = Math.max(min, x.c.width(x.fonts.pct, g) + 28);
  x.c.rect(right - gw, top, gw, 52, gc, 0.16, 10);
  x.c.text(x.fonts.pct, g, right - gw / 2, top + 6, gc, { center: true });
  return gw;
}

function drawRows(x: Ctx, rows: Row[], headline?: string) {
  const { c, fonts } = x;
  const top = 150, bottom = 540;
  const head = headline ? 92 : 0;
  const each = Math.min(rows.length <= 2 ? 120 : 104, Math.floor((bottom - top - head) / Math.max(1, rows.length)));
  const used = head + each * rows.length - (rows.some((r) => r.sub || r.bar != null) ? 6 : 40);
  let y = Math.round(top + Math.max(0, (bottom - top - used) / 2));
  if (headline) { c.text(fonts.big, headline, 64, y - 6, hex(WHITE), { max: W - 128 }); y += head; }
  for (const r of rows) {
    const col = hex(r.color ?? BLUE);
    let right = W - 64;
    if (r.grade) right -= gradeBadge(x, r.grade, right, y - 4, 96) + 20;
    if (r.value) { c.text(fonts.pct, r.value, right, y, col, { right: true }); right -= c.width(fonts.pct, r.value) + 28; }
    let left = 92;
    if (r.icon !== undefined) { avatar(x, r.icon, 64, y - 4, 54, r.label); left = 136; } else c.rect(64, y + 8, 10, 30, col, 1, 3);
    c.text(fonts.name, r.label, left, y, hex(WHITE), { max: right - left });
    if (r.sub && each >= 84) c.text(fonts.small, r.sub, left, y + 50, MUTED, { max: W - 64 - left });
    else if (r.bar != null && each >= 74) {
      c.rect(left, y + 56, W - 64 - left, 10, [255, 255, 255], 0.07, 5);
      c.rect(left, y + 56, Math.max(10, (W - 64 - left) * Math.max(0, Math.min(1, r.bar))), 10, col, 0.9, 5);
    }
    y += each;
  }
}

function drawPlayer(x: Ctx, k: Extract<Card, { layout: 'player' }>) {
  const { c, fonts } = x;
  const size = 300, top = 178;
  avatar(x, k.head, 64, top, size, k.name, { focusY: 0.35 });
  if (k.badge) avatar(x, k.badge, 64 + size - 92, top + size - 92, 92, '', { ring: '#0b0e13' });
  const left = 64 + size + 48, width = W - 64 - left;
  let right = W - 64;
  if (k.grade) right -= gradeBadge(x, k.grade, right, top + 6) + 16;
  c.text(fonts.big, k.name, left, top, hex(WHITE), { max: right - left });
  c.text(fonts.small, k.line, left, top + 80, MUTED, { max: width });
  const n = Math.max(1, k.stats.length), colW = width / n;
  k.stats.forEach((s, i) => {
    const sx = left + i * colW;
    c.text(fonts.big, s.value, sx, top + 140, hex(s.color ?? WHITE), { max: colW - 16 });
    c.text(fonts.small, s.label, sx, top + 212, MUTED, { max: colW - 16 });
  });
  if (k.note) c.text(fonts.small, k.note, left, top + 262, MUTED, { max: width });
}

function drawVersus(x: Ctx, k: Extract<Card, { layout: 'versus' }>) {
  const { c, fonts } = x;
  let top = k.headline ? 146 : 176;
  if (k.headline) { c.text(fonts.big, k.headline, W / 2, top - 4, hex(WHITE), { center: true, max: W - 128 }); top += 84; }
  const size = k.headline ? 140 : 170;
  k.sides.forEach((s, i) => {
    const cx = i ? W - 300 : 300;
    avatar(x, s.icon, cx - size / 2, top, size, s.name, { ring: s.won ? GOOD : undefined });
    c.text(fonts.name, s.name, cx, top + size + 12, hex(WHITE), { center: true, max: 470 });
    c.text(fonts.big, s.value, cx, top + size + 54, hex(s.color ?? WHITE), { center: true });
    if (s.sub) c.text(fonts.small, s.sub, cx, top + size + 120, MUTED, { center: true, max: 470 });
  });
  c.text(fonts.pct, k.mid, W / 2, Math.round(top + size / 2 - 20), MUTED, { center: true });
}

function drawTrade(x: Ctx, k: Extract<Card, { layout: 'trade' }>) {
  const { c, fonts } = x;
  const top = 140;
  c.text(fonts.big, k.headline ?? '', 64, top - 4, hex(WHITE), { max: W - 128 });
  const n = Math.min(3, k.sides.length), gap = 24, colW = (W - 128 - gap * (n - 1)) / n;
  k.sides.slice(0, 3).forEach((s, i) => {
    const left = Math.round(64 + i * (colW + gap)), y = top + 90;
    c.rect(left, y, Math.round(colW), 296, [255, 255, 255], 0.035, 16);
    avatar(x, s.icon, left + 16, y + 16, 52, s.name);
    const gw = gradeBadge(x, s.grade, left + colW - 16, y + 16);
    c.text(fonts.name, s.name, left + 80, y + 22, hex(WHITE), { max: colW - 80 - gw - 30 });
    // Up to four headshots, overlapping, then a +N disc.
    const hs = 96, step = Math.max(40, Math.min(hs + 8, (colW - 32 - hs) / 3));
    const shown = s.heads.slice(0, s.heads.length > 4 ? 3 : 4);
    shown.forEach((h, j) => avatar(x, h, left + 16 + j * step, y + 88, hs, '', { ring: '#141a24', focusY: 0.3 }));
    if (s.heads.length > 4) {
      const lx = left + 16 + 3 * step;
      circle(c, lx + hs / 2, y + 88 + hs / 2, hs / 2 + 4, hex('#141a24'));
      circle(c, lx + hs / 2, y + 88 + hs / 2, hs / 2, DISC);
      c.text(fonts.name, `+${s.heads.length - 3}`, lx + hs / 2, Math.round(y + 88 + hs / 2 - fonts.name.h / 2), hex(WHITE), { center: true });
    }
    const nf = c.width(fonts.name, s.names) <= colW - 32 ? fonts.name : fonts.small;
    c.text(nf, s.names, left + 16, y + 194, nf === fonts.name ? hex(WHITE) : MUTED, { max: colW - 32 });
    c.text(fonts.pct, s.value, left + 16, y + 238, hex(s.color));
    c.text(fonts.small, 'pts added', left + 28 + c.width(fonts.pct, s.value), y + 248, MUTED);
  });
}

export function renderCard(card: Card, webDir: string, imgDir: string): Buffer {
  const { bg, fonts } = load(webDir);
  const c = new Canvas(bg);
  // Paint over the main preview's footer line with the plain background just above it, then write our own.
  for (let y = 566; y < 620; y++) c.px.copy(c.px, y * W * 4, 556 * W * 4, 557 * W * 4);
  c.text(fonts.small, card.foot, 64, 578, MUTED, { max: W - 128 });
  c.text(fonts.small, card.kicker, 64, 100, MUTED, { max: W - 220 });
  const x: Ctx = { c, fonts, pic: (r) => loadImg(r, imgDir, webDir) };
  if (card.layout === 'rows') drawRows(x, card.rows, card.headline);
  else if (card.layout === 'player') drawPlayer(x, card);
  else if (card.layout === 'versus') drawVersus(x, card);
  else drawTrade(x, card);
  return png(c.px);
}

// ---- What to share ----

const name = (s: LeagueState, id: number | null | undefined) => s.teams.find((t) => t.id === id)?.name ?? '?';
const teamIcon = (s: LeagueState, id: number | null | undefined): ImgRef => {
  const t = s.teams.find((x) => x.id === id);
  return { kind: 'team', id: Number(id), logo: t?.logo ?? '', abbr: (t?.abbrev ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) };
};
const head = (p: { id: number; pos: string; pro?: string }): ImgRef | null =>
  p.pos === 'D/ST' ? (p.pro && /^[A-Za-z]{2,4}$/.test(p.pro) ? { kind: 'nfl', abbr: p.pro.toLowerCase() } : null) : p.id > 0 ? { kind: 'head', id: p.id } : null;

/** A trade's share slug: week and teams, with a counter when the same teams trade twice in a week (the season page
 *  numbers them the same way, in the same order). */
export function tradeSlug(t: { week: number; sides: { team: number }[] }, seen: Map<string, number>) {
  const base = `trade-${t.week}-${t.sides.map((x) => x.team).join('-')}`;
  const n = (seen.get(base) ?? 0) + 1;
  seen.set(base, n);
  return n > 1 ? `${base}-${n}` : base;
}

export interface ShareInput {
  s: LeagueState;
  review: SeasonReview | null;
  startSit?: StartSit | null;
  recaps: any[];
  history: HistoryPoint[];
  plays: Record<number, GamePlay[]> | null;
}

/** Everything worth sharing right now. */
export function buildShares({ s, review, startSit, recaps, history, plays }: ShareInput): Share[] {
  const out: Share[] = [];
  /** Runs one card's builder; a bad item is skipped instead of costing every share page. */
  const safe = (f: () => void) => { try { f(); } catch (e) { console.warn('share card skipped:', (e as Error).message); } };
  const site = 'jdkaim.com/playoffs';
  const nflOf = new Map<number, string>(); // player id -> NFL team (D/ST logos in the review and big plays)
  for (const m of s.matchups) for (const bs of Object.values(m.boxes ?? {})) for (const b of bs) for (const p of [...b.starters, ...b.bench]) nflOf.set(p.id, p.proTeam);
  for (const p of review?.rostered ?? []) if (p.pos === 'D/ST' && !nflOf.has(p.id)) nflOf.set(p.id, '');

  // The odds pages.
  safe(() => {
    const t = [...s.sim.teams].filter((x) => x.title > 0).sort((a, b) => b.title - a.title).slice(0, 4);
    if (!t.length) return;
    out.push({
      slug: 'odds', route: '#/odds', title: 'Who wins the Lunch Lads title?', desc: t.map((x) => `${name(s, x.teamId)} ${pc(x.title)}`).join(', '),
      card: { layout: 'rows', kicker: 'Title odds  ·  60,000 simulations', foot: `${site}  ·  live odds`, rows: t.map((x, k) => ({ label: name(s, x.teamId), value: pc(x.title), color: ROW_COLORS[k], icon: teamIcon(s, x.teamId), bar: x.title / t[0].title })) },
    });
  });
  safe(() => {
    const t = [...s.sim.teams].filter((x) => x.toiletLoser > 0).sort((a, b) => b.toiletLoser - a.toiletLoser).slice(0, 4);
    if (!t.length) return;
    out.push({
      slug: 'toilet', route: '#/toilet', title: 'Toilet Bowl watch', desc: t.map((x) => `${name(s, x.teamId)} ${pc(x.toiletLoser)}`).join(', '),
      card: { layout: 'rows', kicker: 'Toilet Bowl  ·  chance to take the punishment', foot: `${site}  ·  live odds`, rows: t.map((x, k) => ({ label: name(s, x.teamId), value: pc(x.toiletLoser), color: [BAD, '#f0894a', GOLD, GRAY][k], icon: teamIcon(s, x.teamId), bar: x.toiletLoser / t[0].toiletLoser })) },
    });
  });

  // Team pages.
  const office = review ? [...review.teams].map((t) => ({ t, v: t.draft + t.pickups + t.trades })).sort((a, b) => b.v - a.v) : [];
  for (const t of s.teams) safe(() => {
    const o = s.sim.teams.find((x) => x.teamId === t.id);
    const k = office.findIndex((x) => x.t.team === t.id);
    const stats: Stat[] = [{ label: 'record', value: `${t.wins}-${t.losses}${t.ties ? `-${t.ties}` : ''}` }];
    if (o && o.title > 0) stats.push({ label: 'title odds', value: pc(o.title), color: GOLD });
    else if (o && o.toiletLoser > 0) stats.push({ label: 'Toilet Bowl risk', value: pc(o.toiletLoser), color: BAD });
    if (k >= 0) { const g = curved(k, office.length); stats.push({ label: 'front office', value: g, color: GRADE_COLOR[g[0]] }); }
    const wk = s.matchups.find((m) => m.matchupPeriod === s.currentMatchupPeriod && (m.homeId === t.id || m.awayId === t.id));
    const opp = wk ? (wk.homeId === t.id ? wk.awayId : wk.homeId) : null;
    const line = wk && opp != null ? `${wk.label} vs ${name(s, opp)}` : `${t.pointsFor.toFixed(1)} points for  ·  ${t.pointsAgainst.toFixed(1)} against`;
    out.push({
      slug: `team-${t.id}`, route: `#/team/${t.id}`, title: t.name, desc: `#${t.seed} seed, ${t.wins}-${t.losses}.${o && o.title > 0 ? ` ${pc(o.title)} to win the title.` : ''}`,
      card: { layout: 'player', kicker: `#${t.seed} seed  ·  ${t.pointsFor.toFixed(1)} points for`, foot: `${site}  ·  team page`, head: teamIcon(s, t.id), name: t.name, line, stats },
    });
  });

  // Playoff matchups with a box score: the score (or the odds before kickoff).
  for (const m of s.matchups) safe(() => {
    if (m.awayId == null || !m.boxes || m.isEstimated) return;
    const hp = m.homeWinProb ?? 0.5;
    const started = m.status !== 'upcoming';
    const lead = m.homePoints >= m.awayPoints ? m.homeId : m.awayId!;
    const title = m.status === 'final' ? `${name(s, m.winnerId)} beat ${name(s, m.winnerId === m.homeId ? m.awayId : m.homeId)}`
      : started ? `${name(s, lead)} leads ${name(s, lead === m.homeId ? m.awayId : m.homeId)}` : `${name(s, m.homeId)} vs ${name(s, m.awayId)}`;
    const sides = [m.homeId, m.awayId].map((t, i): Side => {
      const p = i ? 1 - hp : hp;
      return {
        icon: teamIcon(s, t), name: name(s, t), won: m.status === 'final' && m.winnerId === t,
        value: started ? (i ? m.awayPoints : m.homePoints).toFixed(1) : `${i ? 100 - Math.round(hp * 100) : Math.round(hp * 100)}%`,
        sub: m.status === 'final' ? (m.winnerId === t ? 'winner' : '') : started ? `${pc(p)} to win` : `projected ${(i ? m.awayProjected : m.homeProjected).toFixed(1)}`,
        color: m.status === 'final' ? (m.winnerId === t ? GOOD : BAD) : started ? (p >= 0.5 ? GOOD : WHITE) : i ? BLUE : GOLD,
      };
    }) as [Side, Side];
    out.push({
      slug: `game-${m.id}`, route: `#/game/${m.id}`, title, desc: `${m.label}: ${name(s, m.homeId)} ${m.homePoints.toFixed(1)}, ${name(s, m.awayId)} ${m.awayPoints.toFixed(1)}.`,
      card: { layout: 'versus', kicker: `${m.label}  ·  ${m.status === 'final' ? 'final' : m.status === 'live' ? 'live' : 'win chances'}`, headline: started ? title : undefined, sides, mid: 'vs', foot: `${site}  ·  live scores and odds` },
    });
  });

  // Every rostered player in this week's games.
  const seen = new Set<number>();
  for (const m of s.matchups) for (const [t, boxes] of Object.entries(m.boxes ?? {})) for (const b of boxes) safe(() => {
    if (b.scoringPeriod !== s.currentScoringPeriod) return;
    for (const p of [...b.starters, ...b.bench] as PlayerLine[]) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      const team = Number(t), st = p.game.state;
      const played = st === 'live' || st === 'final' || p.points !== 0;
      const big = p.projected > 0 && p.points >= Math.max(20, 1.5 * p.projected);
      const stats: Stat[] = played
        ? [{ label: st === 'final' ? 'fantasy points' : 'points so far', value: p.points.toFixed(1), color: big ? GOOD : WHITE }, { label: 'ESPN projected', value: p.projected.toFixed(1), color: BLUE }]
        : [{ label: 'our projection', value: (p.ours ?? p.projected).toFixed(1), color: OURS }, { label: 'ESPN projected', value: p.projected.toFixed(1), color: BLUE }];
      out.push({
        slug: `player-${Math.abs(p.id)}`, route: `#/player/${p.id}`,
        title: played ? `${p.name}: ${p.points.toFixed(1)} fantasy points` : `${p.name}: week ${b.scoringPeriod} outlook`,
        desc: `${p.pos} for ${name(s, team)}${p.opponent ? `, ${p.proTeam} ${p.opponent}` : ''}.`,
        card: {
          layout: 'player', kicker: `Week ${b.scoringPeriod}  ·  ${big ? 'balled out' : st === 'live' ? 'live' : st === 'final' ? 'final' : 'outlook'}`,
          foot: `${site}  ·  every play of the game`, head: head({ id: p.id, pos: p.pos, pro: p.proTeam }), badge: teamIcon(s, team), name: p.name,
          line: `${p.pos}  ·  ${p.proTeam}${p.opponent ? ` ${p.opponent.replace(/^@/, '@ ')}` : ''}  ·  ${p.starter ? 'starting' : 'bench'} for ${name(s, team)}`,
          stats, note: big ? `${(p.points / p.projected).toFixed(1)}x the projection` : undefined,
        },
      });
    }
  });

  // This week's big plays: refreshes that swung a matchup by 5 points or more.
  const cur = new Set(s.matchups.filter((m) => m.matchupPeriod === s.currentMatchupPeriod).map((m) => m.id));
  const events = history.flatMap((h, i) => (h.events ?? []).map((e) => ({ e, prev: i > 0 ? history[i - 1].t : e.t - 600_000 }))).filter(({ e }) => cur.has(e.matchupId) && Math.abs(e.delta) >= 0.05);
  for (const { e, prev } of events.slice(-40)) safe(() => {
    const m = s.matchups.find((x) => x.id === e.matchupId);
    if (!m) return;
    const home = m.homeId === e.teamId, after = home ? e.wp : 1 - e.wp, before = home ? e.wp - e.delta : 1 - (e.wp - e.delta);
    const list = plays?.[e.playerId] ?? [];
    const play = list.filter((p) => p.wc != null && p.wc > prev - 480_000 && p.wc <= e.t && Math.sign(p.pts) === Math.sign(e.points)).sort((a, b) => Math.abs(b.pts) - Math.abs(a.pts))[0];
    out.push({
      slug: `play-${Math.floor(e.t / 1000)}-${Math.abs(e.playerId)}`, route: `#/plays/play-${Math.floor(e.t / 1000)}-${Math.abs(e.playerId)}`, title: `${e.name}: ${signed(e.points)} pts, ${name(s, e.teamId)} ${pc(before)} to ${pc(after)}`,
      desc: play ? `Q${play.q} ${play.clk}: ${play.text}` : `${m.label}.`,
      card: {
        layout: 'player', kicker: `Big play  ·  ${m.label}`, foot: `${site}  ·  plays that swung a matchup`,
        head: head({ id: e.playerId, pos: e.playerId < 0 ? 'D/ST' : '', pro: nflOf.get(e.playerId) }), badge: teamIcon(s, e.teamId), name: e.name,
        line: play ? `Q${play.q} ${play.clk}  ·  ${play.text}` : `for ${name(s, e.teamId)}`,
        stats: [{ label: 'fantasy points', value: signed(e.points), color: e.points >= 0 ? GOOD : BAD }, { label: `${name(s, e.teamId)} win chance`, value: `${pc(before)} to ${pc(after)}`, color: after >= before ? GOOD : BAD }],
      },
    });
  });

  // Weekly recaps: the high score, blowout and upset, and each game's result.
  for (const r of recaps) safe(() => {
    if (!r?.complete || !Array.isArray(r.games)) return;
    const g = (id: string) => r.games.find((x: any) => x.id === id);
    const res = (x: any) => (x.homePoints >= x.awayPoints ? [x.homeId, x.awayId, x.homePoints, x.awayPoints] : [x.awayId, x.homeId, x.awayPoints, x.homePoints]);
    const rows: Row[] = [];
    if (r.high) rows.push({ label: `High score: ${name(s, r.high.teamId)}`, value: Number(r.high.points).toFixed(1), sub: 'points, the most this week', color: GOOD, icon: teamIcon(s, r.high.teamId) });
    const blow = g(r.blowout);
    if (blow) { const [w, l, a, b] = res(blow); rows.push({ label: `Blowout: ${name(s, w)} over ${name(s, l)}`, value: `+${(a - b).toFixed(1)}`, sub: 'margin of victory', color: GOLD, icon: teamIcon(s, w) }); }
    if (r.upset) rows.push({ label: `Upset: ${name(s, r.upset.winnerId)} over ${name(s, r.upset.loserId)}`, value: pc(r.upset.pre), sub: 'chance to win before kickoff', color: BLUE, icon: teamIcon(s, r.upset.winnerId) });
    const mvp = r.mvps?.[0];
    if (mvp) rows.push({ label: `MVP: ${mvp.player.name}`, value: Number(mvp.player.points).toFixed(1), sub: 'fantasy points', color: PURPLE, icon: head({ id: mvp.player.id, pos: mvp.player.pos, pro: mvp.player.proTeam }) ?? teamIcon(s, mvp.teamId) });
    out.push({ slug: `recap-${r.week}`, route: `#/recap/${r.week}`, title: `Week ${r.week} recap`, desc: rows.map((x) => `${x.label} (${x.value})`).join('. '), card: { layout: 'rows', kicker: `Week ${r.week} recap`, rows, foot: `${site}  ·  weekly recaps` } });
    for (const x of r.games) safe(() => {
      if (x.awayId == null || x.partial) return;
      const [w, l, a, b] = res(x);
      const pre = x.homeId === w ? x.homePre : 1 - x.homePre;
      out.push({
        slug: `result-${String(x.id).toLowerCase()}`, route: `#/game/${x.id}/${r.week}`, title: `${name(s, w)} beat ${name(s, l)}, ${a.toFixed(1)} to ${b.toFixed(1)}`, desc: `${x.label}.`,
        card: {
          layout: 'versus', kicker: `${x.label}  ·  final${pre != null && pre < 0.4 ? `  ·  upset (${pc(pre)} before kickoff)` : ''}`, headline: `${name(s, w)} won by ${(a - b).toFixed(1)}`,
          sides: [{ icon: teamIcon(s, w), name: name(s, w), value: a.toFixed(1), color: GOOD, won: true, sub: pre != null ? `${pc(pre)} before kickoff` : undefined }, { icon: teamIcon(s, l), name: name(s, l), value: b.toFixed(1), color: BAD, sub: pre != null ? `${pc(1 - pre)} before kickoff` : undefined }],
          mid: 'vs', foot: `${site}  ·  weekly recaps`,
        },
      });
    });
  });

  // Start/sit accuracy: the sharpest and the sloppiest lineups, and the season's costliest call.
  if (startSit?.teams.length) safe(() => {
    const t = startSit.teams, n = t.length;
    const pick = n > 4 ? [t[0], t[1], t[n - 2], t[n - 1]] : t;
    const pct1 = (x: number) => `${(x * 100).toFixed(1)}%`;
    out.push({
      slug: 'startsit', route: '#/season/startsit', title: 'Start/sit accuracy', desc: `${name(s, t[0].team)} set the best lineups (${pct1(t[0].pct)}); ${name(s, t[n - 1].team)} the worst (${pct1(t[n - 1].pct)}).`,
      card: {
        layout: 'rows', kicker: `Start/sit accuracy  ·  weeks 1-${startSit.through}  ·  points vs best possible lineup`, foot: `${site}  ·  points vs the best lineup, every week`,
        rows: pick.map((x) => ({ label: `${t.indexOf(x) + 1}. ${name(s, x.team)}`, grade: curved(t.findIndex((y) => y.pct === x.pct), n), value: pct1(x.pct), color: x.pct >= t[Math.floor(n / 2)].pct ? GOOD : BAD, icon: teamIcon(s, x.team),
          sub: `${(x.optimal - x.points).toFixed(1)} pts left on the bench${x.costly ? `  ·  ${x.costly} loss${x.costly > 1 ? 'es' : ''} from lineup calls` : ''}` })),
      },
    });
  });
  const call = startSit?.calls[0];
  if (call?.benched && call.started) safe(() => {
    const b = call.benched!, st = call.started!;
    out.push({
      slug: 'startsit-worst', route: '#/season/startsit/startsit-worst', title: `Costliest call: ${name(s, call.teamId)} benched ${b.name}`,
      desc: `Week ${call.week}: ${b.name} scored ${b.points.toFixed(1)} on the bench; ${st.name} scored ${st.points.toFixed(1)} in the lineup.${call.costly ? ' The right lineup would have won.' : ''}`,
      card: {
        layout: 'player', kicker: `Costliest start/sit call  ·  week ${call.week}`, foot: `${site}  ·  points vs the best lineup, every week`,
        head: head({ id: b.id, pos: b.pos, pro: b.pro }), badge: teamIcon(s, call.teamId), name: b.name,
        line: `benched by ${name(s, call.teamId)} for ${st.name}`,
        stats: [{ label: 'on the bench', value: b.points.toFixed(1), color: GOOD }, { label: `${st.name.split(' ').slice(-1)[0]} started`, value: st.points.toFixed(1), color: BAD }, { label: 'team pts left', value: call.left.toFixed(1), color: GOLD }],
        note: call.costly ? 'The best lineup would have won the game' : undefined,
      },
    });
  });

  if (review) {
    const pic = (p: { id: number; pos: string }) => head({ id: p.id, pos: p.pos, pro: nflOf.get(p.id) || dstAbbr(p, review) });
    // Trades, graded for each side.
    const through = review.through;
    const tradeSlugs = new Map<string, number>();
    for (const t of review.trades) safe(() => {
      const slug = tradeSlug(t, tradeSlugs);
      if (!t.sides.length || t.sides.some((x) => !Number.isFinite(x.team))) return;
      const early = t.week > through || t.sides.every((x) => x.got.every((g) => g.starts === 0));
      const net = (x: (typeof t.sides)[number]) => x.por - t.sides.filter((o) => o !== x).reduce((a, o) => a + o.por, 0) / Math.max(1, t.sides.length - 1);
      const ranked = [...t.sides].sort((a, b) => b.por - a.por);
      const gap = ranked.length > 1 ? ranked[0].por - ranked[1].por : 0;
      const best = gap >= 1 ? ranked[0] : null; // same rule as the season page: under a point is even
      out.push({
        slug, route: `#/season/trades/${slug}`,
        title: early ? `Trade: ${t.sides.map((x) => name(s, x.team)).join(' and ')}` : `Trade grades: ${t.sides.map((x) => `${name(s, x.team)} ${gradeOf(net(x))}`).join(', ')}`,
        desc: t.sides.map((x) => `${name(s, x.team)} got ${x.got.map((g) => g.player.name).join(', ')}`).join('; '),
        card: {
          layout: 'trade', kicker: `Trade before week ${t.week}  ·  points added in the lineup since`, headline: early ? 'Too soon to tell' : best ? `${name(s, best.team)} won by ${gap.toFixed(1)} pts` : 'About even so far', foot: `${site}  ·  every trade, graded`,
          sides: t.sides.map((x) => ({
            icon: teamIcon(s, x.team), name: name(s, x.team), grade: early ? 'INC' : gradeOf(net(x)), value: signed(x.por), color: early || !best ? BLUE : x === best ? GOOD : BAD,
            heads: x.got.map((g) => pic(g.player)).filter((h): h is ImgRef => !!h), names: x.got.map((g) => g.player.name).join(', ') || 'nobody who stayed',
          })),
        },
      });
    });
    // Pickups: the best and the worst.
    const pk = [...review.pickups].sort((a, b) => b.por - a.por);
    for (const p of [...pk.slice(0, 8), ...pk.slice(-5).filter((x) => x.por < 0)]) safe(() => {
      out.push({
        slug: `pickup-${Math.abs(p.player.id)}-${p.team}`, route: `#/season/pickups/pickup-${Math.abs(p.player.id)}-${p.team}`, title: `${p.player.name}: ${name(s, p.team)}'s pickup, graded ${gradeOf(p.por)}`,
        desc: `${p.kind} add in week ${p.week}, ${signed(p.por)} points added.`,
        card: {
          layout: 'player', kicker: `${p.por >= 0 ? 'Best pickups' : 'Pickups that hurt'}  ·  ${p.kind} add, week ${p.week}${p.droppedBy ? `  ·  dropped by ${name(s, p.droppedBy)}` : ''}`,
          foot: `${site}  ·  points added above a replacement starter`, head: pic(p.player), badge: teamIcon(s, p.team), name: p.player.name, grade: gradeOf(p.por),
          line: `${p.player.pos}  ·  picked up by ${name(s, p.team)}`,
          stats: [{ label: 'points added', value: signed(p.por), color: p.por >= 0 ? GOOD : BAD }, { label: 'weeks started', value: `${p.starts}/${p.weeks}` }, { label: 'started pts', value: `${p.pts < 0 ? '−' : ''}${Math.abs(p.pts).toFixed(1)}` }],
        },
      });
    });
    // Draft steals and busts.
    const dr = [...review.draft].sort((a, b) => b.vsSlot - a.vsSlot);
    for (const [d, kind] of [...dr.slice(0, 5).map((d) => [d, 'steal'] as const), ...dr.slice(-5).map((d) => [d, 'bust'] as const)]) safe(() => {
      out.push({
        slug: `${kind}-${Math.abs(d.player.id)}`, route: `#/season/draft/${kind}-${Math.abs(d.player.id)}`, title: `Draft ${kind}: ${d.player.name} (${name(s, d.team)})`,
        desc: `Drafted ${d.player.pos}${d.posPick} at pick ${d.pick}, finished ${d.player.pos}${d.finish ?? '?'}.`,
        card: {
          layout: 'player', kicker: `Draft ${kind}  ·  pick ${d.pick}, round ${d.round}`, foot: `${site}  ·  draft vs finish`,
          head: pic(d.player), badge: teamIcon(s, d.team), name: d.player.name, grade: gradeOf(d.vsSlot, 4), line: `drafted by ${name(s, d.team)}${d.espnRank ? `  ·  ESPN preseason #${d.espnRank}` : ''}`,
          stats: [{ label: 'drafted', value: `${d.player.pos}${d.posPick}`, color: BLUE }, { label: 'finished', value: d.finish ? `${d.player.pos}${d.finish}` : '–', color: kind === 'steal' ? GOOD : BAD }, { label: 'pts vs pick slot', value: signed(d.vsSlot), color: kind === 'steal' ? GOOD : BAD }],
        },
      });
    });
    // Front office rankings, and the trade calculator.
    if (office.length) safe(() => {
      out.push({
        slug: 'office', route: '#/season/office', title: 'Front office rankings', desc: office.slice(0, 3).map((x) => name(s, x.t.team)).join(', ') + ' lead the league.',
        card: {
          layout: 'rows', kicker: 'Front office rankings  ·  draft + pickups + trades', foot: `${site}  ·  points added above a replacement starter`,
          rows: office.slice(0, 4).map((x, k) => ({ label: name(s, x.t.team), value: signed(x.v), color: ROW_COLORS[k], grade: curved(k, office.length), icon: teamIcon(s, x.t.team), bar: x.v / Math.max(1, office[0].v) })),
        },
      });
      out.push({
        slug: 'calc', route: '#/season/calc', title: 'Would you make this trade?', desc: 'The Lunch Lads trade calculator: any trade, graded on each team\'s best lineup for the rest of the season.',
        card: { layout: 'rows', kicker: 'Trade calculator', headline: 'Would you make this trade?', foot: `${site}  ·  graded on each team's best lineup`, rows: [{ label: 'Pick any players from any two teams', sub: 'starters, bench, D/ST and kickers', color: BLUE }, { label: 'Each side graded on its best lineup', sub: 'ESPN rest-of-season projections, byes included', color: GOOD }] },
      });
    });
  }
  return out;
}

/** A D/ST's NFL team from its name ("Vikings D/ST"), for players not in this week's box scores. */
const NICK: Record<string, string> = {
  Cardinals: 'ari', Falcons: 'atl', Ravens: 'bal', Bills: 'buf', Panthers: 'car', Bears: 'chi', Bengals: 'cin', Browns: 'cle', Cowboys: 'dal', Broncos: 'den',
  Lions: 'det', Packers: 'gb', Texans: 'hou', Colts: 'ind', Jaguars: 'jax', Chiefs: 'kc', Raiders: 'lv', Chargers: 'lac', Rams: 'lar', Dolphins: 'mia',
  Vikings: 'min', Patriots: 'ne', Saints: 'no', Giants: 'nyg', Jets: 'nyj', Eagles: 'phi', Steelers: 'pit', '49ers': 'sf', Seahawks: 'sea', Buccaneers: 'tb',
  Titans: 'ten', Commanders: 'wsh',
};
function dstAbbr(p: { id: number; pos: string }, review: SeasonReview) {
  if (p.pos !== 'D/ST') return '';
  const n = review.rostered.find((x) => x.id === p.id)?.name ?? review.draft.find((x) => x.player.id === p.id)?.player.name ?? review.pickups.find((x) => x.player.id === p.id)?.player.name ?? '';
  return NICK[n.replace(/\s*D\/ST$/, '')] ?? '';
}

// ---- Writing ----

const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Every picture a card needs. */
function refsOf(card: Card): ImgRef[] {
  const out: ImgRef[] = [];
  const add = (r: ImgRef | null | undefined) => { if (r) out.push(r); };
  if (card.layout === 'rows') card.rows.forEach((r) => add(r.icon));
  else if (card.layout === 'player') { add(card.head); add(card.badge); }
  else if (card.layout === 'versus') card.sides.forEach((s) => add(s.icon));
  else card.sides.forEach((s) => { add(s.icon); s.heads.forEach(add); });
  return out;
}

/**
 * Writes each share page (outDir/s/<slug>.html) and its picture (outDir/data/share/<slug>-<hash>.png). Pictures are
 * kept in cacheDir by content hash, so only cards that changed are drawn again.
 */
export async function writeShares(shares: Share[], outDir: string, cacheDir: string, base: string, webDir: string, csp: string) {
  const imgDir = join(cacheDir, 'img');
  mkdirSync(join(outDir, 's'), { recursive: true });
  mkdirSync(join(outDir, 'data', 'share'), { recursive: true });
  mkdirSync(join(cacheDir, 'cards'), { recursive: true });
  const ok = shares.filter((sh) => SLUG.test(sh.slug) && /^#\/[A-Za-z0-9/,-]{0,200}$/.test(sh.route));
  const fetched = await prefetch(ok.flatMap((sh) => refsOf(sh.card)), imgDir);
  let drawn = 0;
  const index: Record<string, string> = {};
  for (const sh of ok) {
    // The hash covers the card and which of its pictures exist, so a picture that arrives later redraws it.
    const have = refsOf(sh.card).map((r) => (r.kind === 'team' ? `${refKey(r)}:${r.logo ?? ''}` : `${refKey(r)}:${existsSync(join(imgDir, `${refKey(r)}.png`))}`));
    const h = createHash('sha1').update(`${CARD_V}:${JSON.stringify(sh.card)}:${have.join(',')}`).digest('hex').slice(0, 10);
    const img = `${sh.slug}-${h}.png`;
    const cached = join(cacheDir, 'cards', img);
    const prev = existsSync(cached) ? readFileSync(cached) : null;
    if (prev && (prev.length < 8 || prev.readUInt32BE(0) !== 0x89504e47)) rmSync(cached, { force: true });
    if (!existsSync(cached)) {
      try { writeFileSync(`${cached}.tmp`, renderCard(sh.card, webDir, imgDir)); renameSync(`${cached}.tmp`, cached); drawn++; } catch (e) { console.warn(`share card ${sh.slug} not drawn:`, (e as Error).message); continue; }
    }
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
<meta name="color-scheme" content="dark light" />
<script src="go.js"></script>
${sh.slug === 'calc' ? '<noscript>' : ''}<meta http-equiv="refresh" content="0; url=../${esc(sh.route)}" />${sh.slug === 'calc' ? '</noscript>' : ''}
</head><body>
<p><a href="../${esc(sh.route)}">${esc(sh.title)}</a></p>
</body></html>
`);
    index[sh.slug] = sh.route;
  }
  // The trade calculator's links carry the trade after the page name (s/calc.html#/season/calc/...); this script
  // passes a well-formed one on to the app. Every other page goes on with its meta refresh.
  writeFileSync(join(outDir, 's', 'go.js'), `(function () {
  var h = location.hash;
  if (/^#\\/season\\/calc\\/\\d{1,4}-\\d{1,4}\\/-?\\d{1,9}(,-?\\d{1,9}){0,99}$/.test(h)) location.replace('../' + h);
  else if (/\\/calc\\.html$/.test(location.pathname)) location.replace('../#/season/calc');
})();
`);
  writeFileSync(join(outDir, 'data', 'share.json'), JSON.stringify(index));
  // Drop pictures no card uses any more (old scores, old grades).
  const keep = new Set(readdirSync(join(outDir, 'data', 'share')));
  for (const f of readdirSync(join(cacheDir, 'cards'))) if (!keep.has(f)) rmSync(join(cacheDir, 'cards', f), { force: true });
  pruneImgs(imgDir, new Set(ok.flatMap((sh) => refsOf(sh.card)).map(refKey)));
  return { drawn, fetched };
}
