// Decides whether a scheduled run should publish, from the live site's data/meta.json, before anything is installed.
//   node scripts/gate.mjs https://www.jdkaim.com/playoffs   -> writes run=true|false to $GITHUB_OUTPUT
// Publishes during NFL game windows (every run), otherwise once the data is about an hour old, and once a day
// after the season is decided. Anything other than a scheduled or timer run (a push, a manual run) always publishes.
import { appendFileSync } from 'node:fs';

const MIN = 60_000;
const site = (process.argv[2] ?? '').replace(/\/+$/, '');

async function decide() {
  // The external timer (cron-job.org) dispatches with inputs.timer=true; treat that like a scheduled run.
  const scheduled = process.env.GITHUB_EVENT_NAME === 'schedule' || process.env.TIMER === 'true';
  if (process.env.GITHUB_EVENT_NAME && !scheduled) return [true, `${process.env.GITHUB_EVENT_NAME} run`];
  let meta;
  try {
    const r = await fetch(`${site}/data/meta.json?v=${Date.now()}`, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) return [true, `meta.json: HTTP ${r.status}`];
    meta = await r.json();
  } catch (e) {
    return [true, `meta.json unreadable (${e?.message ?? e})`];
  }
  const now = Date.now();
  // A missing or future timestamp would make every age check false and stop scheduled runs for good.
  if (!Number.isFinite(meta?.updatedAt) || meta.updatedAt > now + 10 * MIN) return [true, 'meta.json has no usable updatedAt'];
  const age = now - meta.updatedAt;
  if (meta.seasonOver) return [age > 24 * 60 * MIN, `season over, data ${Math.round(age / MIN)} min old`];
  // From 30 minutes before kickoff (inactives, lineup changes) to 90 after the window (stat corrections, late games).
  const inGame = (meta.gameWindows ?? []).some(([a, b]) => now >= a - 30 * MIN && now <= b + 90 * MIN);
  if (inGame) return [true, 'NFL games on'];
  return [age > 55 * MIN, `no games, data ${Math.round(age / MIN)} min old`];
}

const [run, why] = await decide();
console.log(`${run ? 'publish' : 'skip'}: ${why}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `run=${run}\n`);
