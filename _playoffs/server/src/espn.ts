// Thin client for ESPN's fantasy API and the public NFL scoreboard.
// Credentials (espn_s2 + SWID cookies) come from the environment and never leave the server.
import { lookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';

const FANTASY = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl';
const SCOREBOARD = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';

export interface EspnConfig {
  leagueId: string;
  season: number;
  espnS2?: string;
  swid?: string;
}

async function getJson(url: string, cfg: EspnConfig | null, filter?: unknown): Promise<any> {
  const headers: Record<string, string> = { accept: 'application/json' };
  const u = new URL(url);
  // Same rule as the image fetcher: cookies only over https to espn.com hosts, whatever the caller passed.
  if (cfg?.espnS2 && cfg?.swid && u.protocol === 'https:' && isEspnHost(u.hostname)) headers.cookie = `espn_s2=${cfg.espnS2}; SWID=${cfg.swid}`;
  if (filter) headers['x-fantasy-filter'] = JSON.stringify(filter);
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`ESPN ${res.status} for ${url.split('?')[0]}`);
  return res.json();
}

function leagueUrl(cfg: EspnConfig, views: string[], extra = '') {
  const v = views.map((x) => `view=${x}`).join('&');
  return `${FANTASY}/seasons/${cfg.season}/segments/0/leagues/${cfg.leagueId}?${v}${extra}`;
}

/** Settings, teams, standings and every matchup's score. */
export const fetchLeague = (cfg: EspnConfig) =>
  getJson(leagueUrl(cfg, ['mSettings', 'mTeam', 'mStandings', 'mMatchupScore']), cfg);

/** All rosters with player projections for the given scoring period. */
export const fetchRosters = (cfg: EspnConfig, scoringPeriod: number) =>
  getJson(leagueUrl(cfg, ['mRoster'], `&scoringPeriodId=${scoringPeriod}`), cfg);

/** Box scores (lineups with points) for the matchups of one matchup period, at one scoring period. */
export const fetchBoxScores = (cfg: EspnConfig, matchupPeriod: number, scoringPeriod: number) =>
  getJson(leagueUrl(cfg, ['mMatchup', 'mMatchupScore'], `&scoringPeriodId=${scoringPeriod}`), cfg, {
    schedule: { filterMatchupPeriodIds: { value: [matchupPeriod] } },
  });

/** NFL teams, bye weeks and the full pro schedule (kickoff times by scoring period). */
export const fetchProSchedule = (cfg: EspnConfig) =>
  getJson(`${FANTASY}/seasons/${cfg.season}?view=proTeamSchedules_wl`, null);

/** Live NFL game states (clock, quarter) for one regular season week. */
export const fetchScoreboard = (cfg: EspnConfig, week: number) =>
  getJson(`${SCOREBOARD}?seasontype=2&week=${week}&dates=${cfg.season}`, null);

/** One NFL game's play-by-play (drives and plays, with yard lines and wall-clock times). */
export const fetchGameSummary = (eventId: number) =>
  getJson(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=${eventId}`, null);

/** Every NFL player ESPN tracks, with weekly actual stats for the season (used for calibration). */
export const fetchPlayerPool = (cfg: EspnConfig, scoringPeriod: number) =>
  getJson(leagueUrl(cfg, ['kona_player_info'], `&scoringPeriodId=${scoringPeriod}`), cfg, {
    players: {
      limit: 1500,
      sortPercOwned: { sortPriority: 1, sortAsc: false },
      filterStatsForTopScoringPeriodIds: { value: scoringPeriod, additionalValue: [`00${cfg.season}`, `10${cfg.season}`] },
    },
  });

/** Cookies only ever go to espn.com itself or its subdomains, over https. */
export const isEspnHost = (host: string) => host === 'espn.com' || host.endsWith('.espn.com');

// Team logos are URLs that league members choose, so fetching them must not reach internal addresses.
const PRIVATE = new BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) PRIVATE.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::', 127], ['64:ff9b::', 96], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) PRIVATE.addSubnet(a, p, 'ipv6');
// (BlockList also matches IPv4-mapped IPv6 like ::ffff:127.0.0.1 against the IPv4 ranges.)
const isPrivate = (ip: string) => PRIVATE.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');

// Checked at connect time (not before), so DNS rebinding can't slip an internal address past it.
function safeLookup(host: string, opts: any, cb: (err: Error | null, address: any, family?: number) => void) {
  lookup(host, opts, (err, address: string | LookupAddress[], family?: number) => {
    if (err) return cb(err, address, family);
    const all = Array.isArray(address) ? address.map((a) => a.address) : [address];
    if (all.some(isPrivate)) return cb(new Error(`blocked address for ${host}`), address, family);
    cb(null, address, family);
  });
}

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml']);
const MAX_IMAGE = 2 * 1024 * 1024;
type Image = { type: string; body: Buffer };

function getOnce(url: URL, cfg: EspnConfig, signal: AbortSignal): Promise<{ location?: string; image?: Image | null }> {
  return new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return resolve({ image: null });
    if (isIP(host) && isPrivate(host)) return resolve({ image: null });
    // ESPN's image host refuses requests without a User-Agent (and 406s an image/* Accept).
    const headers: Record<string, string> = { 'user-agent': 'lunch-lads-playoffs' };
    if (url.protocol === 'https:' && isEspnHost(host) && cfg.espnS2 && cfg.swid) headers.cookie = `espn_s2=${cfg.espnS2}; SWID=${cfg.swid}`;
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, { headers, lookup: safeLookup as any, signal }, (res: IncomingMessage) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) { res.resume(); return resolve({ location: res.headers.location }); }
      const type = String(res.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase().replace('image/jpg', 'image/jpeg');
      if (status !== 200 || !IMAGE_TYPES.has(type) || Number(res.headers['content-length'] ?? 0) > MAX_IMAGE) { res.destroy(); return resolve({ image: null }); }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_IMAGE) { res.destroy(); resolve({ image: null }); } else chunks.push(c);
      });
      res.on('end', () => resolve({ image: { type, body: Buffer.concat(chunks) } }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

/**
 * Fetches an image (team logo) by URL. Redirects are followed by hand so the cookie check runs on every hop;
 * private/internal addresses, non-image responses and anything over 2 MB are refused.
 */
export async function fetchImage(src: string, cfg: EspnConfig): Promise<Image | null> {
  const signal = AbortSignal.timeout(15_000);
  let url = new URL(src);
  for (let hop = 0; hop < 4; hop++) {
    const r = await getOnce(url, cfg, signal);
    if (!r.location) return r.image ?? null;
    url = new URL(r.location, url);
  }
  return null;
}

/** Season review inputs: the draft, one period's transactions, rosters with weekly points, and the player pool. */
export const fetchSettings = (cfg: EspnConfig) => getJson(leagueUrl(cfg, ['mSettings', 'mTeam']), cfg);
export const fetchDraft = (cfg: EspnConfig) => getJson(leagueUrl(cfg, ['mDraftDetail']), cfg);
export const fetchTransactions = (cfg: EspnConfig, sp: number) => getJson(leagueUrl(cfg, ['mTransactions2'], `&scoringPeriodId=${sp}`), cfg);
export const fetchPoolRanks = (cfg: EspnConfig, sp: number) =>
  getJson(leagueUrl(cfg, ['kona_player_info'], `&scoringPeriodId=${sp}`), cfg, { players: { limit: 1500, sortPercOwned: { sortPriority: 1, sortAsc: false } } });
/** The league's activity feed (transactions, settings changes; it also carries chat, which is never read or stored). */
export const fetchActivity = (cfg: EspnConfig) => getJson(leagueUrl(cfg, ['kona_league_messageboard']), cfg);
