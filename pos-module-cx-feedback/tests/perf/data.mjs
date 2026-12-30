// Synthetic reviews for the performance test (CX-19). No AI calls: `seed` writes
// reviews that are already analysed, `import` sends reviews without a comment.
//
//   node tests/perf/data.mjs cx-dev seed 10000    survey perf-10k, analysed reviews + mentions, full stats rebuild
//   node tests/perf/data.mjs cx-dev import 300    the host contract: import_started, reviews/upsert, timing
//   node tests/perf/data.mjs cx-dev count         rows of the perf survey
//   node tests/perf/data.mjs cx-dev clean         deletes them (async) and the survey
//
// After `import`, end import mode with install/import_finished: it rebuilds every
// survey's stats and starts the AI backfill of ALL pending reviews of the instance,
// so the script only prints the call (check that `count` shows 0 pending first).
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const [env, command, amount] = process.argv.slice(2);
if (!command) { console.error('usage: node tests/perf/data.mjs <env> seed|import|count|clean [reviews]'); process.exit(2); }
if (env !== 'cx-dev' && process.env.PERF_ALLOW_ENV !== env) {
  console.error(`writes synthetic data: only cx-dev, or set PERF_ALLOW_ENV=${env}`); process.exit(2);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-perf-'));
const KEY = 'perf-10k';
function run(liquid) {
  const file = path.join(dir, 'run.liquid');
  fs.writeFileSync(file, liquid);
  const out = execFileSync('pos-cli', ['exec', 'liquid', env, '-f', file], { cwd: root, encoding: 'utf8' }).trim();
  if (/Liquid error|"errors"|not found/i.test(out)) throw new Error(out.slice(0, 500));
  return out;
}
// The JSON travels in a parse_json block: no Liquid delimiters inside.
const json = data => `{% parse_json d %}${JSON.stringify(data).replace(/\{%/g, '').replace(/\{\{/g, '{ {')}{% endparse_json %}`;

// Repeatable random numbers.
let state = 7;
const random = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; };
const pick = list => list[Math.floor(random() * list.length)];
const weights = Array.from({ length: 58 }, (_, i) => 1 / (i + 1) ** 1.05);
const weightSum = weights.reduce((a, b) => a + b);
function agency() {
  let r = random() * weightSum;
  for (let i = 0; i < 58; i++) { r -= weights[i]; if (r <= 0) return String(i).padStart(2, '0'); }
  return '57';
}
const GOOD = ['Inspector arrived on time and was very professional', 'Great communication, quick report', 'Easy to schedule and thorough inspection', 'Very knowledgeable, explained the code issues'];
const BAD = ['Report took two weeks and nobody answered', 'Inspector was late and missed items', 'Hard to reschedule and fees were unclear'];
const START = Date.UTC(2022, 2, 9, 8);
const DAYS = Math.floor((Date.now() - START) / 86400000) - 1;
function review(n) {
  const r = random();
  const score = r < 0.96 ? 5 : r < 0.986 ? 4 : r < 0.993 ? 3 : r < 0.995 ? 2 : 1;
  const at = new Date(START + Math.floor(random() * DAYS) * 86400000 + Math.floor(random() * 600) * 60000).toISOString();
  return { n, score, at, agency: agency(), comment: `${pick(score >= 4 ? GOOD : BAD)} (perf ${n})`, type: pick(['Building', 'Electrical', 'Plumbing', 'Mechanical', 'Fire']), quadrant: pick(['NW', 'NE', 'SW', 'SE']) };
}

const surveyLiquid = `{% liquid
  function sv = 'modules/cx_feedback/queries/surveys/find', key: '${KEY}'
  unless sv
    assign o = { "key": "${KEY}", "name": "Perf 10k", "origin": "imported", "source": "perf", "status": "live", "fields": [{ "key": "inspection_type", "label": "Inspection type", "filter": true }, { "key": "quadrant", "label": "Quadrant", "filter": true }] }
    function r = 'modules/cx_feedback/commands/surveys/create', object: o
    assign sv = r.survey
  endunless
  function topics = 'modules/cx_feedback/queries/topics/all_active'
  assign out = { "id": null, "topics": null }
  assign out.id = sv.id
  assign out.topics = topics
  echo out | json
%}`;

if (command === 'seed') {
  const { id, topics } = JSON.parse(run(surveyLiquid));
  const total = Number(amount || 10000);
  for (let start = 0; start < total; start += 200) {
    const reviews = [], mentions = [];
    for (let n = start; n < Math.min(total, start + 200); n++) {
      const v = review(n);
      const used = [...topics].sort(() => random() - 0.5).slice(0, pick([1, 1, 2, 2, 3]));
      const sentiments = used.map(() => (v.score >= 4 && random() < 0.93 ? 'positive' : random() < 0.7 ? 'negative' : 'neutral'));
      const count = s => sentiments.filter(x => x === s).length;
      const common = {
        survey_id: String(id), reviewed_at: v.at, review_day: v.at.slice(0, 10), agency_id: `perf-${v.agency}`, score: v.score,
        property_pairs: [`inspection_type=${v.type}`, `quadrant=${v.quadrant}`], search_text: v.comment.toLowerCase(),
        topic_ids: used.map(t => t.id), topic_sentiments: used.map((t, i) => `${t.id}:${sentiments[i]}`), sentiments: [...new Set(sentiments)].sort(),
      };
      reviews.push({
        ...common, source: 'perf', external_id: `p${n}`, score_max: 5, comment: v.comment, comment_hash: `perf${n}`, customer_name: `Perf Customer ${n % 900}`,
        agency_name: `Perf Agency ${v.agency}`, channel: 'api', analysis_status: 'analysed', analysed_at: v.at, dictionary_version: 1,
        mentions_positive: count('positive'), mentions_neutral: count('neutral'), mentions_negative: count('negative'),
        properties: JSON.stringify({ inspection_type: v.type, quadrant: v.quadrant }),
      });
      mentions.push(used.map((t, i) => ({ ...common, topic_id: t.id, topic_name: t.name, sentiment: sentiments[i], quote: v.comment.slice(0, 40) })));
    }
    const out = run(`${json({ reviews, mentions })}{% liquid
  assign recs = []
  for r in d.reviews
    assign rec = { "table": "modules/cx_feedback/cx_review", "properties": null }
    assign rec.properties = r
    assign recs << rec
  endfor
  graphql made = 'modules/cx_feedback/records/create_many', records: recs
  assign ms = []
  for rec in made.records
    assign i = forloop.index0
    for m in d.mentions[i]
      assign m.review_id = rec.id
      assign mr = { "table": "modules/cx_feedback/cx_review_topic", "properties": null }
      assign mr.properties = m
      assign ms << mr
    endfor
  endfor
  graphql mm = 'modules/cx_feedback/records/create_many', records: ms
  for r in d.reviews
    assign props = {}
    for kv in r.property_pairs
      assign p = kv | split: '='
      assign props[p[0]] = p[1]
    endfor
    assign sig = r.agency_id | append: props.inspection_type | append: props.quadrant
    unless seen contains sig
      assign seen = seen | append: '|' | append: sig
      assign fr = { "survey_id": null, "agency_id": null, "agency_name": null, "properties": null }
      assign fr.survey_id = r.survey_id
      assign fr.agency_id = r.agency_id
      assign fr.agency_name = r.agency_name
      assign fr.properties = props
      function _ = 'modules/cx_feedback/commands/facets/ensure', review: fr
    endunless
  endfor
  echo made.records.size
%}`);
    console.log(`${start}: ${out} reviews`);
  }
  const first = new Date(START), day = d => d.toISOString().slice(0, 10);
  run(`{% background j = 'modules/cx_feedback/commands/stats/recount_range', day_from: '${day(first)}', day_to: '${day(new Date(START + 9 * 86400000))}', survey_id: '${id}', chain: true, stop_day: '${day(new Date())}', run_id: 'perf-seed', priority: 'low', max_attempts: 3 %}{{ j }}`);
  console.log(`survey ${id}: stats rebuild queued (settings.stats_heartbeat.run_id = perf-seed when done)`);
} else if (command === 'import') {
  const { id } = JSON.parse(run(surveyLiquid));
  const total = Number(amount || 300), per = 50;
  run(`{% function _ = 'modules/cx_feedback/commands/install/import_started' %}ok`);
  let ms = 0, stored = 0;
  const wall = Date.now();
  for (let start = 0; start < total; start += per) {
    const items = [];
    for (let n = start; n < Math.min(total, start + per); n++) {
      const v = review(n);
      items.push({ source: 'perf', survey_id: String(id), external_id: `imp${n}`, score: v.score, score_max: 5, comment: '', customer_name: `Perf Customer ${n}`, agency_id: `perf-${v.agency}`, agency_name: `Perf Agency ${v.agency}`, reviewed_at: v.at, properties: { inspection_type: v.type, quadrant: v.quadrant } });
    }
    const out = JSON.parse(run(`${json({ items })}{% liquid
  assign t0 = 'now' | to_time | strftime: '%s%L' | plus: 0
  assign o = { "stored": 0, "queued": 0, "ms": 0 }
  for item in d.items
    function r = 'modules/cx_feedback/commands/reviews/upsert', object: item
    if r.valid and r.changed
      assign o.stored = o.stored | plus: 1
    endif
    if r.analysis_queued
      assign o.queued = o.queued | plus: 1
    endif
  endfor
  assign t1 = 'now' | to_time | strftime: '%s%L' | plus: 0
  assign o.ms = t1 | minus: t0
  echo o | json
%}`));
    ms += out.ms; stored += out.stored;
    console.log(`${start}: ${out.stored} stored, ${out.queued} analyses queued, ${out.ms} ms`);
  }
  console.log(`${stored} reviews, ${(ms / stored).toFixed(1)} ms per review on the server, ${((Date.now() - wall) / 1000).toFixed(0)} s in all`);
  console.log(`import mode is still ON. Finish with: {% function _ = 'modules/cx_feedback/commands/install/import_finished' %}`);
} else if (command === 'count' || command === 'clean') {
  const tables = ['cx_review', 'cx_review_topic', 'cx_stat_day', 'cx_facet'];
  const counts = () => run(`{% liquid
  function sv = 'modules/cx_feedback/queries/surveys/find', key: '${KEY}'
  assign out = { "survey": null }
  assign out.survey = sv.id
  assign tables = '${tables}' | split: ','
  for t in tables
    assign table = 'modules/cx_feedback/' | append: t
    assign f = { "table": { "value": null }, "properties": [{ "name": "survey_id", "value": null }] }
    assign f.table.value = table
    assign f.properties[0].value = sv.id | default: '0' | append: ''
    graphql c = 'modules/cx_feedback/records/count', filter: f
    assign out[t] = c.records.total_entries
    assign f.properties = []
    graphql c = 'modules/cx_feedback/records/count', filter: f
    assign all = t | append: '_every_survey'
    assign out[all] = c.records.total_entries
  endfor
  assign f = { "table": { "value": "modules/cx_feedback/cx_review" }, "properties": [{ "name": "source", "value": "perf" }] }
  graphql c = 'modules/cx_feedback/records/count', filter: f
  assign out.source_perf = c.records.total_entries
  assign f.properties[0] = { "name": "analysis_status", "value": "pending" }
  graphql c = 'modules/cx_feedback/records/count', filter: f
  assign out.pending_every_survey = c.records.total_entries
  echo out | json
%}`);
  const before = counts();
  console.log(before);
  const id = JSON.parse(before).survey;
  if (command === 'clean') {
    if (!/^\d+$/.test(String(id))) { console.error('no perf survey: nothing deleted'); process.exit(1); }
    for (const t of tables) {
      console.log(t, run(`{% graphql d %}mutation { d: records_delete_all(table: "modules/cx_feedback/${t}", sync: false, filter: { properties: [{ name: "survey_id", value: "${id}" }] }) { count } }{% endgraphql %}{{ d.d.count }}`));
    }
    console.log('cx_survey', run(`{% graphql d %}mutation { d: records_delete_all(table: "modules/cx_feedback/cx_survey", sync: true, filter: { id: { value: "${id}" }, properties: [{ name: "key", value: "${KEY}" }] }) { count } }{% endgraphql %}{{ d.d.count }}`));
  }
} else { console.error(`unknown command ${command}`); process.exit(2); }
fs.rmSync(dir, { recursive: true });
