// Server time of the CX Feedback pages (CX-19): full GET, one request at a time.
//
//   node tests/perf/measure.mjs <env> <runs> [case filter] [dump dir]
//
// Signs in through the example app (tests/.e2e-token). Prints median, p95 and max,
// and the numbers read from the page (KPIs, header, summary). With a dump dir the
// normalised HTML of every case is written there: diff two runs to prove that a
// change did not alter a page. `from`/`to` are the module's date parameters
// (unknown parameters are ignored and give the default 30 days).
import { chromium } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const [env, runsArg = '5', only = '', dump = ''] = process.argv.slice(2);
if (!env) { console.error('usage: node tests/perf/measure.mjs <env> <runs> [case filter] [dump dir]'); process.exit(2); }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const base = JSON.parse(fs.readFileSync(path.join(root, '.pos'), 'utf8'))[env].url.replace(/\/$/, '');
const token = fs.readFileSync(path.join(root, 'tests/.e2e-token'), 'utf8').trim();
const runs = Number(runsArg);
const big = '/cx-feedback/surveys/' + (process.env.PERF_SURVEY || 'perf-10k');
const small = '/cx-feedback/surveys/inspection_reviews';
const all = 'from=2022-03-01&to=2026-12-30';
const cases = {
  trivial: '/cx-example/sign-in',
  small_reviews: `${small}/reviews`,
  small_analytics: `${small}/analytics`,
  small_analytics_range_all: `${small}/analytics?range=all`,
  small_drivers: `${small}/drivers`,
  reviews: `${big}/reviews`,
  reviews_all: `${big}/reviews?${all}`,
  reviews_agency: `${big}/reviews?${all}&agency[]=perf-00`,
  reviews_search: `${big}/reviews?${all}&q=report`,
  reviews_multi: `${big}/reviews?${all}&score[]=1&score[]=2&sentiment[]=negative`,
  reviews_prop: `${big}/reviews?${all}&prop[quadrant][]=NW`,
  analytics: `${big}/analytics`,
  analytics_all: `${big}/analytics?${all}`,
  analytics_range_all: `${big}/analytics?range=all`,
  analytics_month: `${big}/analytics?${all}&group=month`,
  analytics_agency: `${big}/analytics?${all}&agency[]=perf-00`,
  analytics_prop: `${big}/analytics?${all}&group=month&prop[quadrant][]=NW`,
  drivers: `${big}/drivers`,
  drivers_all: `${big}/drivers?${all}`,
  drivers_agency: `${big}/drivers?${all}&agency[]=perf-00`,
  drivers_prop: `${big}/drivers?${all}&prop[quadrant][]=NW`,
  surveys: '/cx-feedback/surveys',
};
const normalise = html => html
  .replace(/(name="authenticity_token" value=")[^"]*/g, '$1')
  .replace(/(data-[a-z-]*csrf[a-z-]*=")[^"]*/g, '$1')
  .replace(/([?&](?:amp;)?updated=)\d+/g, '$1');

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(`${base}/cx-example/sign-in`);
await page.fill('#token', token);
await page.selectOption('#as', 'admin');
await Promise.all([page.waitForNavigation(), page.click('button[type=submit]')]);

let failed = 0;
for (const [name, url] of Object.entries(cases)) {
  if (only && !new RegExp(only).test(name)) continue;
  const times = [];
  let body = '', status = 0;
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    const response = await page.request.get(base + url, { timeout: 60000 });
    body = await response.text();
    times.push(performance.now() - start);
    status = response.status();
    if (status !== 200) failed++;
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.min(times.length - 1, Math.ceil(times.length * 0.95) - 1)];
  const kpis = [...body.matchAll(/data-cx-kpi="([^"]+)"[^>]*>([^<]*)/g)].map(m => `${m[1]}=${m[2].trim()}`).join(' ');
  const meta = (body.match(/data-cx-survey-meta>([^<]*)/) || [])[1] || '';
  console.log([name.padEnd(25), status, 'median', Math.round(times[times.length >> 1]), 'p95', Math.round(p95), 'max', Math.round(times.at(-1)), 'KB', Math.round(body.length / 1024), '|', meta, '|', kpis].join(' '));
  if (dump) { fs.mkdirSync(dump, { recursive: true }); fs.writeFileSync(path.join(dump, `${name}.html`), normalise(body)); }
}
await browser.close();
process.exit(failed ? 1 : 0);
