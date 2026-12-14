// Decides whether a scheduled run should publish, from the published meta.json, before anything is installed.
//   node scripts/gate.mjs <pages site> <live-data url>   -> writes run=true|false and pages=true|false to $GITHUB_OUTPUT
// run: poll and push fresh data to the live-data branch. pages: also redeploy GitHub Pages (code changes, or
// the Pages copy is about an hour old), since Pages deploys every 5 minutes kept freezing (Dec 13).
// Publishes during NFL game windows (every run), otherwise once the data is about an hour old, and once a day
// after the season is decided. Anything other than a scheduled or timer run (a push, a manual run) always publishes.
import { appendFileSync } from 'node:fs';

const MIN = 60_000;
const site = (process.argv[2] ?? '').replace(/\/+$/, '');
const live = (process.argv[3] ?? '').replace(/\/+$/, '');

async function readMeta(url) {
  try {
    const r = await fetch(`${url}/meta.json?v=${Date.now()}`, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) return null;
    const m = await r.json();
    return Number.isFinite(m?.updatedAt) && m.updatedAt <= Date.now() + 10 * MIN ? m : null;
  } catch { return null; }
}

async function decide() {
  // The external timer (cron-job.org) dispatches with inputs.timer=true; treat that like a scheduled run.
  const scheduled = process.env.GITHUB_EVENT_NAME === 'schedule' || process.env.TIMER === 'true';
  if (process.env.GITHUB_EVENT_NAME && !scheduled) return [true, `${process.env.GITHUB_EVENT_NAME} run`];
  // Fresh data lives on the live-data branch; the Pages copy is the fallback (and the only copy before the first push).
  const meta = (live && await readMeta(live)) || await readMeta(`${site}/data`);
  const now = Date.now();
  // A missing or future timestamp would make every age check false and stop scheduled runs for good.
  if (!meta) return [true, 'no usable meta.json'];
  const age = now - meta.updatedAt;
  if (meta.seasonOver) return [age > 24 * 60 * MIN, `season over, data ${Math.round(age / MIN)} min old`];
  // From 30 minutes before kickoff (inactives, lineup changes) to 90 after the window (stat corrections, late games).
  const inGame = (meta.gameWindows ?? []).some(([a, b]) => now >= a - 30 * MIN && now <= b + 90 * MIN);
  if (inGame) return [true, 'NFL games on'];
  return [age > 55 * MIN, `no games, data ${Math.round(age / MIN)} min old`];
}

const [run, why] = await decide();
const scheduled = process.env.GITHUB_EVENT_NAME === 'schedule' || process.env.TIMER === 'true';
let pages = run;
if (run && scheduled) {
  const pm = await readMeta(`${site}/data`);
  pages = !pm || Date.now() - pm.updatedAt > 55 * MIN;
}
console.log(`${run ? 'publish' : 'skip'}: ${why}${run ? (pages ? ' (and redeploy Pages)' : ' (data only)') : ''}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `run=${run}\npages=${pages}\n`);
