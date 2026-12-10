// Play-by-play for the players on fantasy rosters: what each one did, play by play, from ESPN's public NFL
// game summaries. ESPN's text gives the yard line, yards, direction (left/middle/right) and pass depth
// (short/deep), which is enough for a zone chart; exact catch spots and routes (Next Gen Stats) aren't public.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GamePlay } from './types.js';

const NAME = String.raw`[A-Z][a-zA-Z]{0,2}\.\s?(?:St\. |Van |Mc)?[A-Z][A-Za-z'\-]+(?:\s(?:Jr\.|Sr\.|III|II|IV|V))?`;
const reLead = new RegExp(`^(${NAME})`);
const norm = (s: string) => s.toLowerCase().replace(/\b(jr|sr|iii|ii|iv|v)\b\.?/g, '').replace(/[^a-z]/g, '');
const clockSec = (c?: string) => { const [m, s] = (c ?? '0:00').split(':').map(Number); return (m || 0) * 60 + (s || 0); };

export interface RosterPlayer { id: number; name: string; pro: number }
type Stats = Record<number, number>;

/** Splits "Ja.Williams" into a first-name prefix and a normalized last name. */
function splitAbbrev(n: string): [string, string] | null {
  const m = n.match(/^([A-Za-z]{1,3})\.\s?(.*)$/);
  return m ? [m[1].toLowerCase(), norm(m[2])] : null;
}

/** Fantasy points for cumulative stats, with the league's 100/200/300/400-yard bonuses. */
export function makeScorer(items: { statId: number; points: number }[]) {
  const w = new Map(items.map((i) => [i.statId, i.points]));
  const bonus = (st: Stats) => {
    const py = st[3] ?? 0, ry = st[24] ?? 0, cy = st[42] ?? 0;
    return (py >= 400 ? w.get(18) ?? 0 : py >= 300 ? w.get(17) ?? 0 : 0)
      + (ry >= 200 ? w.get(38) ?? 0 : ry >= 100 ? w.get(37) ?? 0 : 0)
      + (cy >= 200 ? w.get(57) ?? 0 : cy >= 100 ? w.get(56) ?? 0 : 0);
  };
  return (st: Stats) => {
    let p = 0;
    for (const [k, v] of Object.entries(st)) if (![17, 18, 37, 38, 56, 57].includes(Number(k))) p += (w.get(Number(k)) ?? 0) * v;
    return p + bonus(st);
  };
}

interface RawEvent { name: string; team: number; st: Stats; play: Omit<GamePlay, 'pts' | 'role'>; role: GamePlay['role'] }

/** Reads one game summary into per-player events (only offensive skill plays: passes, targets, runs, sacks, fumbles, 2-pt tries). */
function parsePlays(summary: any): RawEvent[] {
  const out: RawEvent[] = [];
  const comp = summary?.header?.competitions?.[0];
  const abbrOf = new Map<number, string>((comp?.competitors ?? []).map((c: any) => [Number(c.team?.id), c.team?.abbreviation]));
  const plays = (summary?.drives?.previous ?? []).flatMap((d: any) => d.plays ?? []);
  const current = summary?.drives?.current?.plays ?? [];
  for (const p of [...plays, ...current]) {
    let text: string = p.text ?? '';
    for (let k = 0; k < 4; k++) {
      text = text.replace(/^\s*(\([^)]*\)\s*)+/, '')
        .replace(/^.*?(reported in as eligible|Direct snap to [^.]*?|is now playing [^.]*?|Shotgun|Pistol|[A-Z][a-z]+ formation)\.\s*/, '')
        .replace(/^\s*(\([^)]*\)\s*)+/, '');
    }
    if (/No Play|NULLIFIED|REVERSED/i.test(text)) continue;
    const off = Number(p.start?.team?.id ?? 0);
    const per = Number(p.period?.number ?? 1);
    const clk = String(p.clock?.displayValue ?? '');
    const el = Math.min(1, (Math.min(per, 4) - 1) * 0.25 + (900 - clockSec(clk)) / 3600);
    const los = Number(p.start?.yardsToEndzone ?? 0);
    const wc = p.wallclock ? Date.parse(p.wallclock) : NaN;
    const base = { q: per, clk, el: Math.round(el * 1000) / 1000, los, text: text.slice(0, 220), ...(Number.isFinite(wc) ? { wc } : {}) };
    const yards = (s: string) => { const m = s.match(/for (-?\d+) yards?/); return m ? Number(m[1]) : 0; };
    const sideOf = (s: string): 'L' | 'M' | 'R' => (/\bleft\b/.test(s) ? 'L' : /\bright\b/.test(s) ? 'R' : 'M');
    const add = (name: string, role: GamePlay['role'], st: Partial<Stats>, extra: Partial<GamePlay>) =>
      out.push({ name, team: off, role, st: st as Stats, play: { ...base, kind: 'run', yds: 0, side: 'M', deep: false, td: false, ...extra } as any });

    if (/TWO-POINT CONVERSION/.test(text)) {
      if (!/ATTEMPT SUCCEEDS/.test(text)) continue;
      const m = text.match(new RegExp(`ATTEMPT\\. (${NAME}) pass to (${NAME})`));
      if (m) { add(m[1], 'passer', { 19: 1 }, { kind: 'two' }); add(m[2], 'target', { 44: 1 }, { kind: 'two' }); }
      else { const r = text.match(new RegExp(`ATTEMPT\\. (${NAME}) rushes`)); if (r) add(r[1], 'rusher', { 26: 1 }, { kind: 'two' }); }
      continue;
    }
    const lead = text.match(reLead)?.[1];
    if (!lead) continue;
    const rest = text.slice(lead.length);
    const first = rest.split(/\.\s/)[0];
    const td = /TOUCHDOWN/.test(text);
    const type = String(p.type?.text ?? '');
    if (/^ pass/.test(rest) && !/sacked/.test(first)) {
      const tgt = rest.match(new RegExp(` to (${NAME})`))?.[1];
      const intc = /INTERCEPTED/.test(rest), inc = /incomplete/.test(first);
      const y = !inc && !intc ? yards(rest) : 0;
      const deep = /\bdeep\b/.test(first);
      const side = sideOf(first);
      const kind = intc ? 'int' : inc ? 'inc' : 'catch';
      add(lead, 'passer', { 0: 1, ...(inc || intc ? {} : { 1: 1, 3: y }), ...(td && !intc ? { 4: 1 } : {}), ...(intc ? { 20: 1 } : {}) }, { kind, yds: y, side, deep, td: td && !intc, target: tgt });
      if (tgt) add(tgt, 'target', { 58: 1, ...(inc || intc ? {} : { 53: 1, 42: y }), ...(td && !intc ? { 43: 1 } : {}) }, { kind, yds: y, side, deep, td: td && !intc });
    } else if (/sacked/.test(first)) {
      add(lead, 'passer', { 64: 1 }, { kind: 'sack', yds: yards(first) });
    } else if (/^ (up the middle|left|right|scrambles|kneels|rushed|to |for |pushed|ran |guard|tackle|end|middle)/.test(rest)
      && !/(punts|kicks|field goal|extra point|spiked)/.test(first) && /Rush|Touchdown|Fumble/.test(type)) {
      const y = yards(rest.split(/FUMBLES|Lateral/)[0]);
      const tdRun = td && /Rushing Touchdown/.test(type);
      add(lead, 'rusher', { 23: 1, 24: y, ...(tdRun ? { 25: 1 } : {}) }, { kind: 'run', yds: y, side: /up the middle/.test(first) ? 'M' : sideOf(first), td: tdRun });
    }
    const fm = text.match(new RegExp(`(${NAME}) FUMBLES`));
    if (fm) {
      const rec = text.match(/RECOVERED by ([A-Z]{2,3})-/)?.[1];
      const lost = !!rec && rec !== abbrOf.get(off);
      add(fm[1], 'fumble', { 68: 1, ...(lost ? { 72: 1 } : {}) }, { kind: 'fumble' });
    }
  }
  return out;
}

/**
 * Builds each rostered player's plays for this week's started games. Finished games are parsed once and kept
 * in dataDir (a few KB each); live games are refetched every run.
 */
export async function buildPlays(
  dataDir: string, season: number, sp: number,
  games: { id: number; state: string; home: number; away: number }[],
  roster: RosterPlayer[], score: (st: Stats) => number, fetchSummary: (id: number) => Promise<any>,
): Promise<Record<number, GamePlay[]>> {
  const out: Record<number, GamePlay[]> = {};
  for (const g of games) {
    if (g.state !== 'live' && g.state !== 'final') continue;
    const mine = roster.filter((r) => r.pro === g.home || r.pro === g.away);
    if (!mine.length) continue;
    const file = join(dataDir, `pbp-${season}-${sp}-${g.id}.json`);
    let events: RawEvent[] | null = null;
    if (g.state === 'final' && existsSync(file)) {
      try { events = JSON.parse(readFileSync(file, 'utf8')); } catch { events = null; }
    }
    if (!events) {
      try { events = parsePlays(await fetchSummary(g.id)); } catch { continue; }
      if (g.state === 'final' && events.length) writeFileSync(file, JSON.stringify(events));
    }
    // Match "Ja.Williams" to a rostered player on that NFL team: same last name, first name starting with the prefix.
    const owner = new Map<string, number | null>();
    const who = (name: string, team: number) => {
      const key = `${team}:${name}`;
      if (owner.has(key)) return owner.get(key)!;
      const ab = splitAbbrev(name);
      const hits = ab ? mine.filter((r) => {
        if (r.pro !== team) return false;
        const parts = r.name.split(' ');
        return parts[0].toLowerCase().startsWith(ab[0]) && norm(parts.slice(1).join(' ')) === ab[1];
      }) : [];
      const id = hits.length === 1 ? hits[0].id : null;
      owner.set(key, id);
      return id;
    };
    const cum = new Map<number, Stats>();
    for (const e of events) {
      const id = who(e.name, e.team);
      if (id == null) continue;
      const st = cum.get(id) ?? {};
      const before = score(st);
      for (const [k, v] of Object.entries(e.st)) st[Number(k)] = (st[Number(k)] ?? 0) + v;
      cum.set(id, st);
      (out[id] ??= []).push({ ...e.play, role: e.role, pts: Math.round((score(st) - before) * 100) / 100 });
    }
  }
  return out;
}
