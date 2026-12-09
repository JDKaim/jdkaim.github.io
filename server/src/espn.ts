// Thin client for ESPN's fantasy API and the public NFL scoreboard.
// Credentials (espn_s2 + SWID cookies) come from the environment and never leave the server.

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
  if (cfg?.espnS2 && cfg?.swid) headers.cookie = `espn_s2=${cfg.espnS2}; SWID=${cfg.swid}`;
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

/** Every NFL player ESPN tracks, with weekly actual stats for the season (used for calibration). */
export const fetchPlayerPool = (cfg: EspnConfig, scoringPeriod: number) =>
  getJson(leagueUrl(cfg, ['kona_player_info'], `&scoringPeriodId=${scoringPeriod}`), cfg, {
    players: {
      limit: 1500,
      sortPercOwned: { sortPriority: 1, sortAsc: false },
      filterStatsForTopScoringPeriodIds: { value: scoringPeriod, additionalValue: [`00${cfg.season}`, `10${cfg.season}`] },
    },
  });
