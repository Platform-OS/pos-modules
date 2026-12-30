# CX Feedback (`cx_feedback`)

AI topic and sentiment analysis of customer reviews for platformOS apps. Every review comment is
tagged with topics from a dictionary the admins control, each with its own sentiment
(positive / neutral / negative) and the quote that supports it. Admins get a Reviews list,
Analytics (drivers, trends) and the Dictionary.

The module calls the Anthropic Messages API directly from Liquid with **the installer's own API
key**. Only the comment text is sent. Default model: `claude-haiku-5-5` (about $0.07–0.20 per
1,000 reviews).

- Dependencies: `core`, `common-styling`. Dev: `tests`.
- Access: decided by the host through a hook; denied requests get 404.
- Status: backend (CX-00 – CX-10) and UI pages (CX-11 – CX-16) complete; host integration in CX-17;
  surveys, survey invites and the answer page, and the Support Desk integration (iteration 3,
  CX-47 – CX-61; see "Support Desk integration").

## Install

### Before you start

- pos-cli 6 or newer, with the target instance added (`pos-cli env add`).
- An Anthropic API key from the installer's own account. Without one, reviews are stored and
  shown, but no topics are found.
- The host already signs users in: CX has no login of its own.
- Try it on a staging instance first.

### Steps

1. **Add the module to the host repository.** Once it is in the module registry:

   ```bash
   pos-cli modules install cx_feedback
   ```

   `cx_feedback` is **not in the registry yet**. Until it is published, copy the folder
   `modules/cx_feedback` from this repository into the host's `modules/`, copy `pos-module.json`
   to `modules/cx_feedback/pos-module.json`, and install the two dependencies in the host:

   ```bash
   pos-cli modules install common-styling
   pos-cli modules install core
   ```

   Check the lock file afterwards: pos-cli can also upgrade other modules. `common-styling` must be
   1.39.0 or newer and `core` 2.1.11 or newer.

2. **Deploy the host app:** `pos-cli deploy <env>`. A migration creates the first survey
   ("Inspection reviews").

3. **Run the setup:** `pos-cli generate run modules/cx_feedback/generators/install`. It asks for the
   API key, model, review property keys with labels and time zone. The key goes through a 0600
   temporary file and is never printed or put on a command line. The setup also creates the
   12-topic starter dictionary when there is none, schedules the nightly job and creates the survey
   link secret. Running it again changes only what differs.

4. **Decide who may open it.** The setup writes
   `app/lib/hooks/hook_cx_feedback_can_access.liquid`, which refuses everyone. Put your own rule in
   it ("Access hook" below) and deploy again.

5. **Send reviews.** Call `reviews/upsert` wherever the host creates or changes a review, and
   `reviews/remove` where it deletes one ("Review sync" below).

6. **Import the existing reviews** ("Importing existing reviews" below). This starts the paid AI
   analysis. To import without it, first set `analysis_enabled` to `false` (see "Cost and model").

7. **Add a link** to `/cx-feedback/surveys` in the host's navigation. To show CX inside the host's
   own page, open it in a same-origin iframe with `?embed=1`.

### Check that it works

- `/cx-feedback/surveys` opens for an allowed user, and answers 404 signed out.
- Create a review with a comment in the host. It appears under Reviews, and its topics follow
  within seconds. The charts follow after about 30 seconds.
- Dictionaries shows no warning about a missing key and no failed analyses.

### Cost and model

Each comment is one API call; reviews without a comment cost nothing. With the default
`claude-haiku-5-5`, expect about $0.07–0.20 per 1,000 reviews. A backfill of more than 500 reviews
uses the Batches API at half price. Changing the dictionary does not analyse old reviews again.

Change the model or the key by running the setup again. To stop all AI calls, for example for an
import or while the use of AI is being approved:

```bash
pos-cli exec liquid <env> "{% liquid function _ = 'modules/cx_feedback/commands/settings/set', key: 'analysis_enabled', value: false %}"
```

Reviews then wait as pending. When you set it back to `true`, call
`modules/cx_feedback/commands/backfill/start` the same way: it uses the half-price Batches API for
more than 500 reviews. If you don't, the nightly job sends them as normal, full-price calls.

### Troubleshooting

| You see | Cause and fix |
|---|---|
| 404 on every CX page | The access hook is missing, not deployed, or does not return exactly `true` for this user. |
| Banner "Topic analysis is not configured" | No API key on this instance. Run the setup again. |
| Banner "Topic analysis is turned off" | `analysis_enabled` is `false`. |
| Failed analyses | `transient`: the API was busy or down and three attempts failed. `permanent`: the API refused the request; check the key, its credit and the model name. `refusal` / `invalid_output`: this comment got no usable answer. Fix the cause and use **Retry failed** on Dictionaries. |
| A review is listed but not in the charts | Charts are counted 30 seconds after a change, and again every night at 02:00 for the last 400 days. `import_finished` counts imported reviews of any age, which can take several minutes. To recount older days by hand, run the recount below. |
| Every review pending after an import | `import_finished` was not called, so import mode is still on. Call it. |
| A property does not show on a review | Its key is not among the survey's fields. Add it in the survey's settings. |

Recount charts for a range of days (at most 10 days per call; `chain` continues to `stop_day`):

```bash
pos-cli exec liquid <env> "{% liquid background j = 'modules/cx_feedback/commands/stats/recount_range', day_from: '2026-01-01', day_to: '2026-01-10', chain: true, stop_day: '2026-03-31', run_id: 'manual-1' %}"
```

### Update

Replace the module (step 1), read the CHANGELOG and deploy. If reviews were imported with a version
from before 30 December 2026, call `import_finished` once: older versions counted only 400 days. Migrations run on deploy and are safe to
run again. Keep the key and secret constants: a new `CX_FEEDBACK_SURVEY_SECRET` makes survey links
that were already sent invalid.

## Surveys (iteration 3, CX-47)

Every review, mention row and stat row belongs to a survey (`cx_survey`), so feedback types are
never mixed.

| Field | Meaning |
|---|---|
| `key` | Unique slug `^[a-z][a-z0-9_-]{1,49}$` (used in URLs), e.g. `inspection_reviews` |
| `name`, `description` | Shown in the UI (name required, ≤ 120 chars) |
| `origin` | `imported` (reviews come from the host via upsert) or `native` (answers collected by CX) |
| `source` | Imported surveys only: the host `source` of their reviews, e.g. `accela_mp` |
| `status` | `draft` · `live` · `closed` |
| `question`, `label_low`, `label_high`, `comment_question`, `thanks_text` | Survey texts |
| `scale_min`, `scale_max` | Fixed at 1 and 5 (other values are refused) |
| `fields` | `[{ key, label, filter }]`, stored as JSON (`value_json`); replaces `settings.property_keys` |
| `position`, `created_by`, `updated_by` | Order in lists; who created / changed it |

```liquid
function s    = 'modules/cx_feedback/queries/surveys/find', key: 'inspection_reviews'   # or id:
function list = 'modules/cx_feedback/queries/surveys/all'                                # by position
function r = 'modules/cx_feedback/commands/surveys/create', object: { "key": "support_desk", "name": "Support feedback", "status": "draft", "created_by": "42" }
function r = 'modules/cx_feedback/commands/surveys/update', id: s.id, object: { "name": "…", "updated_by": "42" }
function r = 'modules/cx_feedback/commands/surveys/set_status', id: s.id, status: 'live', updated_by: '42'
→ { valid, errors, survey }
```

### Migration `migrations/surveys_v1`

Idempotent and resumable; a second run changes nothing. It runs on deploy (module migration
`20261209120000_surveys_v1`) and from the install generator (`install/apply`); run it by hand with:

```bash
pos-cli exec liquid <env> "{% liquid function r = 'modules/cx_feedback/commands/migrations/surveys_v1' %}{{ r | json }}"
```

1. Creates the imported survey `inspection_reviews` ("Inspection reviews", live) when missing:
   source = the `source` all existing reviews share, else `accela_mp` (pass `source:` to choose);
   fields = `settings.property_keys` with their labels, `filter: true`. Stores
   `settings.default_survey_id`.
2. Assigns every review without a survey (and its mention rows) to it, 500 per background job.
3. Each batch recounts the stats of its days exactly (`stats/recount_range`, every survey), which
   replaces the old stat rows without a survey.

Progress: `settings.surveys_v1` = `{ status: running | done, survey_id, assigned, finished_at }`.
`settings.property_keys` stays readable as a fallback for one release (`helpers/survey_fields`).
CX-48: survey fields drive the review property list, the filter form and `filters_from_params`;
filter options (`cx_facet`, which gained `survey_id`; uid `<survey_id>|agency|<id>` /
`<survey_id>|prop|<key>|<value>`) are per survey. Module migration
`20261210090000_facets_by_survey` rebuilds them once `surveys_v1` is done.

## Host contract

### 1. Access hook (required)

`app/lib/hooks/hook_cx_feedback_can_access.liquid` receives `params.user` (context.current_user)
and `params.permission`. Return `true` to allow. `false`, `nil` or no hook = 404 on every
`/cx-feedback` URL.

```liquid
{% liquid
  # e.g. DOB back-office users only
  assign roles = params.user.roles | default: []
  if roles contains 'backoffice' or roles contains 'admin'
    return true
  endif
  return false
%}
```

### 2. Review sync

Call when a review is created or changed (idempotent; an unchanged review costs one read):

```liquid
function result = 'modules/cx_feedback/commands/reviews/upsert', object: {
  "source": "tertius",               required (host system name)
  "external_id": "12345",            required (host review id)
  "agency_id": "77",                 required for imported surveys (part of every stats key);
                                     native survey answers default to "_none" (CX-61)
  "score": 4, "score_max": 5,        score required, integer 1..score_max; score_max default 5 (max 10)
  "reviewed_at": "2026-12-04T15:20:00Z",   required, ISO 8601 with time (a bare date means 12:00 UTC)
  "comment": "…", "customer_name": "…", "agency_name": "…",
  "project_number": "7391", "inspector_name": "…",
  "customer_id": "u-77",             optional (iteration 2): the reviewer's user id in the host
  "customer_email": "a@example.com", optional: the reviewer's email (validated, lower-cased)
  "properties": { "ward": "6", "permit": "B2611-0482" }   only configured keys are displayed
  "survey_key": "inspection_reviews",  optional (iteration 3); or "survey_id"
  "channel": "api",                  optional: api (default for new reviews) | email_link
  "context": { "ticket_number": "T-1042", "subject": "…" },   optional (survey answers)
  "answered_by_email": "a@example.com"   optional (survey answers; validated, lower-cased)
}
→ { valid, errors, review_id, survey_id, changed, analysis_queued }
```

- A new review or a changed comment is analysed in the background (typically 1–3 s).
- Display-only changes (agency name, inspector…) are stored without a new analysis.
- Blank comment → status `no_text` (no API call).
- `customer_id` / `customer_email`: a key that is not sent keeps the stored value; a blank value
  clears it. `customer_id` is copied onto the review's mention rows (`cx_review_topic`).
- Survey: `survey_id`, else `survey_key`, else the imported survey whose `source` equals the
  review's `source`, else the default survey (`settings.default_survey_id`, created by the
  migration when missing). An unknown `survey_id` / `survey_key` is an error (`errors.survey`).
  A review is unique by (survey, source, external_id): the same host id in two surveys is two
  reviews. A review stored before the migration (no survey) is adopted by the next upsert.
- `channel`, `context`, `answered_by_email`: a key that is not sent keeps the stored value.
- `properties` keys `inspection_type`, `inspector`, `client_company`, `quadrant`, `permit` are
  always kept in `property_pairs` (`key=value`) for the shared review filter, even when
  `property_keys` does not list them (they are then not displayed).

Backfill of the reviewer on existing reviews (no re-analysis, no events, nothing sent), in
batches of up to 500 from a host background job:

```liquid
function result = 'modules/cx_feedback/commands/reviews/backfill_customers', source: 'tertius', items: [
  { "external_id": "12345", "customer_id": "u-77", "customer_email": "a@example.com" }, …
]
→ { valid, errors, updated, unchanged, missing: [external_id], invalid: [{ external_id, errors }] }
```
A host review stored in several surveys is updated in each.
Reviews whose client has no account are left out of the batch. Properties can be backfilled by
upserting the review again (no re-analysis unless the comment changed).

When a review is deleted in the host:

```liquid
function result = 'modules/cx_feedback/commands/reviews/remove', source: 'tertius', external_id: '12345', survey_key: 'inspection_reviews'
→ { removed, review_id, survey_id }
```
`survey_key` / `survey_id` are optional and resolved like the upsert; the stats of the review's
survey, day and agency are recounted.

### 3. Importing existing reviews

```liquid
function _ = 'modules/cx_feedback/commands/install/import_started'   # no per-review jobs
# … upsert every existing review (paged) …
function _ = 'modules/cx_feedback/commands/install/import_finished'  # rebuilds stats, starts the backfill
```

`import_finished` rebuilds the statistics of the last 400 days first, then the older days from the
oldest review on (dates before 2000 are left out of the charts). The nightly job (02:00) rebuilds only the last 400 days: older days
are recounted when one of their reviews changes, or by calling `import_finished` again.

The backfill sends up to 500 pending reviews as live calls (jobs of 20); more go through the
Message Batches API (50% price, polled every 5 minutes). Progress: `settings.backfill`.

## Settings (`helpers/settings`, stored in `cx_setting`)

| Key | Default | Meaning |
|---|---|---|
| `app_title` | `CX Feedback` | Product name in the page titles (e.g. `TP CX Feedback`) |
| `model` | `claude-haiku-5-5` | Model id |
| `property_keys` | `[]` | `[{ key, label }]` in display order; empty = keep every key |
| `timezone` | `UTC` | Day boundaries for filters and stats |
| `analysis_enabled` | `true` | `false` stops sending (reviews stay pending, banner) |
| `confidence_min` | `0.5` | Mentions below it are dropped |
| `dictionary_version` | `1` | Bumped on every dictionary change |
| `import_mode` | `false` | Set by import_started / import_finished |
| `backfill`, `nightly`, `stats_heartbeat` | – | Job state |
| `default_survey_id` | – | The survey pages and stats read when none is given (CX-47) |
| `app_url` | – | Optional origin + path prefix of the CX pages (e.g. `https://host/app/backoffice`) for review links sent to Support Desk from background jobs (CX-57) |
| `surveys_v1` | – | Surveys migration state |
| `support_starter_topics` | – | When and by whom the Support starter topics were added (CX-54) |

The API key is the constant `modules/cx_feedback/ANTHROPIC_API_KEY`, never a setting.

## Events

| Event | Payload | Consumer |
|---|---|---|
| `cx_feedback_review_pending` | review_id | analysis (`commands/analysis/run`) |
| `cx_feedback_review_analysed` | review_id, survey_id, day, agency_id, previous_day, previous_agency_id | stats recount (30 s, coalesced); ticket rules (CX-59, only with Support Desk) |
| `cx_feedback_review_removed` | review_id, survey_id, day, agency_id | stats recount |
| `cx_feedback_review_analysis_failed` | review_id, day, agency_id | ticket rules (CX-59; topic conditions don't match). Host: notifications. Once, when a review is finally marked `failed` |

Hosts may add their own consumers (`lib/consumers/<event>/<name>.liquid`).
Note: `cx_feedback_review_analysed` / `_analysis_failed` are also published for reviews analysed
by the import backfill; a host that notifies on them should skip old reviews (e.g. mark them
notified, or check `day`) before an import.

## Notifications and shared review filter (iteration 2)

Interface with the notifications module (`~/pos/CX/iteration2-contract.md`). The definition
files are data-only front matter; nothing in `cx_feedback` depends on the notifications module.

### Filter JSON (stored as a string by notification setups and recipient lists)

```json
{ "scores": [1, 2],
  "topics": { "match": "any", "rows": [{ "topic_id": "123", "sentiment": "negative" }, { "topic_id": "456", "sentiment": "" }] },
  "agency_ids": [], "inspection_types": [], "inspector_ids": [], "client_companies": [], "quadrants": [], "permits": [],
  "survey_id": "102281", "props": { "department": ["Billing"] } }
```
`survey_id` scopes the filter to one survey (CX-48). A stored filter without `survey_id` means the
default survey; `check` writes the default id in. `props` holds values of the survey's other
filter fields (`cx_survey.fields` with `filter != false`); keys must be such fields (else
`errors.props`), and match `property_pairs` `<key>=<value>`. A payload whose survey differs from
the filter's survey never matches.
Keys combine with AND, values within a list with OR; empty = no restriction. A topic row matches
a review with that topic and sentiment (blank = any); `all` needs every row, `any` one.
Topic rows never match a review whose analysis did not succeed. Reviews without `customer_id`
never appear in people results; removed reviews are deleted, so never match.
Property lists match `property_pairs` `inspection_type=`, `inspector=` (inspector_ids),
`client_company=`, `quadrant=`, `permit=`.

### Provider `cx_reviews` (`lib/notifications/filters/cx_reviews.liquid`)

| Metadata | Call | Returns |
|---|---|---|
| `form` | `render 'modules/cx_feedback/filters/review_filter', prefix:, filter:, options:` (+ optional `no_topics`, `no_topics_text`, `reads_as` (false hides), `reads_as_lead`, `reads_as_empty`, `errors`, `id`) | inputs `<prefix>[scores][]`, `<prefix>[topics][match]`, `<prefix>[topics][rows][N][topic_id\|sentiment]`, `<prefix>[agency_ids][]`, … ; own CSS/JS (`pos-cx-filter.*`), event `cx:filter-change` |
| `options` | `function o = 'modules/cx_feedback/queries/filters/options'` (optional `survey_id`) | `{ survey_id, survey:{id,key,name}, keys:[…], topics:[{id,name}], agencies:[{id,name}], inspection_types:[], inspectors:[], client_companies:[], quadrants:[], permits:[], props:{key:[…]}, more:{}, surveys:[{id,key,name,status,is_default}], by_survey:{<id>: options} }` — without `survey_id`: the default survey plus `by_survey` for every survey (the form switches surveys client-side) |
| `match` | `function ok = 'modules/cx_feedback/helpers/filters/match', filter:, payload:` | true / false |
| `people` | `function p = 'modules/cx_feedback/queries/filters/people', filter:, days:, page:, per_page:` (optional `max_reviews`, default 20,000) | `{ results:[{user_id,email,name,meta:{agency,reviews,last}}], total_people, total_reviews, page, total_pages, per_page, complete }` |
| `sentence` | `function s = 'modules/cx_feedback/helpers/filters/sentence', filter:, options:` | e.g. `score is 1 or 2 AND (Punctuality is negative OR Communication is mentioned)`; `''` when empty |
| `check` | `function r = 'modules/cx_feedback/commands/filters/check', object:` | `{ valid, errors, object }` (object = normalised filter; store `object \| json`) |

`filter` may be the stored JSON string, a hash or the form params. `people` groups matching
reviews in Liquid (about 1.5 s per 20,000 reviews); past `max_reviews` it returns
`complete: false` (total_reviews stays exact). Background sending should pass a larger
`max_reviews`.

### Trigger `cx_review_analysed`

Files: `lib/notifications/triggers/cx_review_analysed.liquid` (params `review_id`, optional
`host`; `filter_provider: cx_reviews`; recipients `dob_admins`, `cx_agency_managers` — resolvers
the host provides; empty `default_rules`), `lib/notifications/templates/cx_review_analysed/en.liquid`,
`lib/notifications/groups/cx_feedback.liquid` (label CX Feedback, roles admin, position 0).
Optional param `base` (path prefix of the host's module pages, e.g. `/app/backoffice`) makes
`url` the survey-aware link `<base>/cx-feedback/surveys/<key>/reviews?review=<id>`; a `link`
param still wins (`link + id`). Variables add `survey_url`, `survey.id`, `survey.key`, `survey.name`.
The payload is `queries/reviews/payload` (review_id, score, comment, quote, day, customer
{id,name,email}, agency {id,name}, agency_id, inspector, project, properties {…}, topics
[{id,name,sentiment}], negative_topics, positive_topics, negative_topics_text,
positive_topics_text, analysis_status, survey {id,key,name}, survey_url,
url → `<base>/cx-feedback/surveys/<key>/reviews?review=<id>`).

Host consumers of `cx_feedback_review_analysed` and `cx_feedback_review_analysis_failed`:

```liquid
function n = 'modules/cx_feedback/commands/reviews/mark_notified', review_id: event.review_id
# → { valid, errors, first } — first is true only once per review (conditional update)
if n.first
  function _ = 'modules/notifications/commands/trigger', key: 'cx_review_analysed', params: { "review_id": event.review_id }
endif
```

## Contract for the UI pages (CX-11+)

Pages start with the gate and read data only through these queries:

```liquid
{% liquid
  # platformos-check-disable ConvertIncludeToRender, UnreachableCode
  include 'modules/cx_feedback/helpers/require_access', permission: 'cx_feedback.reviews.view'
  include 'modules/cx_feedback/helpers/require_csrf'          # POST pages only
  # platformos-check-enable ConvertIncludeToRender, UnreachableCode
  function filters = 'modules/cx_feedback/helpers/filters_from_params', params: context.params
  function page    = 'modules/cx_feedback/queries/reviews/search', filters: filters, per_page: 20
  function chips   = 'modules/cx_feedback/queries/reviews/mentions', review_ids: ids
  function summary = 'modules/cx_feedback/queries/reviews/summary', filters: filters
  function stats   = 'modules/cx_feedback/queries/stats/range', from: filters.from, to: filters.to, agencies: filters.agencies, survey_id: filters.survey_id
  function banner  = 'modules/cx_feedback/helpers/config_status'        # null | not_configured | disabled
%}
```

**URL parameters** (`helpers/filters_from_params`): `range=7d|30d|90d|12m|all` (default 30d) or
`from=YYYY-MM-DD&to=YYYY-MM-DD`; `score[]`; `agency[]`; `topic[]` (topic record ids);
`sentiment[]=positive|neutral|negative`; `prop[<key>][]` (configured keys only); `q`;
`cursor=<reviewed_at ISO>|<id>`. Normalised result:
`{ range, from, to, scores, agencies, topics, sentiments, props, q, cursor, review_id, survey_id }`.
`survey_id` is the `survey_id:` argument of `filters_from_params`, else the default survey; the
review list, summary and mention counts read that survey only.
OR within a filter, AND between filters; topic + sentiment together match the pair.
`q` matches every word in the comment and the customer name (case and accents ignored).

| Query | Returns |
|---|---|
| `queries/reviews/search` (filters, per_page ≤ 100) | `{ results, total_entries, next_cursor }`, newest first, keyset paging. Take the total from the first page. Review fields: see `graphql/reviews/search.graphql` (`properties` is a hash; show it in `settings.property_keys` order with the labels). |
| `queries/reviews/mentions` (review_ids) | `{ "<review id>": [{ topic_id, topic_name, sentiment, quote }] }` (topic_name is a snapshot, so deleted/renamed topics still show) |
| `queries/reviews/summary` (filters) | `{ reviews, avg_score, scores: {"1".."5"}, mentions: { positive, neutral, negative, total } }` — 8 count queries (see D-04) |
| `queries/review_topics/count` (filters, sentiment) | number |
| `queries/stats/range` (from, to, agencies, topics, survey_id) | `{ totals: { reviews, score_sum, score_1..5, positive, neutral, negative, mentions, avg_score }, topics: { id: { reviews, score_sum, positive, neutral, negative, mentions } }, days: { "YYYY-MM-DD": { …totals, topics: {…} } }, rows }`; blank agencies = all agencies; one survey only (blank = the default survey). Stat keys: `<survey_id>\|<day>\|<agency_id or _all>\|<topic_id or _all>` |
| `queries/topics/all_active`, `queries/topics/all` (status) | `[{ id, name, name_key, description, examples, status, position }]` |
| `queries/analysis/status` | `{ analysed, pending, failed, no_text, stale_pending, failed_display, configured, analysis_enabled, banner, heartbeat_at, heartbeat_stale, backfill }` |
| `commands/topics/create` (object: { name, description, examples }) | `{ valid, errors, id }` (Build/Check/Execute; unique name, ≤ 80 chars) |

Endpoints shipped: `POST /cx-feedback/analysis/retry` (CSRF; `respond=json` → `{"ok":true}`,
otherwise redirect to `/cx-feedback/dictionaries?retry=queued`).

## UI pages (CX-11 – CX-16, survey URLs since CX-49)

| Path | Permission | |
|---|---|---|
| `/cx-feedback/surveys` | `cx_feedback.reviews.view` | Surveys list (CX-50): one card per survey, header button "+ New survey" |
| `/cx-feedback/surveys/new` (+ POST, CSRF) | `cx_feedback.surveys.manage` | New survey form with live email preview (CX-53) |
| `/cx-feedback/surveys/:survey_key/settings` (+ POST, CSRF) | `cx_feedback.surveys.manage` | Survey settings (CX-52): details, fields, status, ticket rules slot |
| `/cx-feedback/surveys/:survey_key/reviews` | `cx_feedback.reviews.view` | filters, search, cards, infinite scroll (`/cx-feedback/reviews/items?survey=<key>`) |
| `/cx-feedback/surveys/:survey_key/analytics` | `cx_feedback.analytics.view` | average score, review count and topic sentiment over time (the former Trends tab) |
| `/cx-feedback/surveys/:survey_key/drivers` | `cx_feedback.analytics.view` | top topics, problematic / praised areas, from `cx_stat_day` rows |
| `/cx-feedback/reviews/values.json?survey=<key>` | `cx_feedback.reviews.view` | type-ahead for agency / property options |
| `/cx-feedback/dictionaries` (+ POST `/dictionary/topics`, CSRF) | `cx_feedback.dictionary.manage` | topics, status strip, Used by line, Support starter offer |
| POST `/cx-feedback/dictionaries/starter` (CSRF) | `cx_feedback.dictionary.manage` | adds the Support starter topics once (CX-54) |
| POST `/cx-feedback/analysis/retry` (CSRF) | `cx_feedback.analysis.retry` | Retry failed |

Survey pages (CX-51) share the header partial `surveys/header`: breadcrumb (Surveys › name),
name, origin label, totals line (all-time count, average, scale), a "Survey settings" gear
(`…/settings`) and the tabs Reviews / Analytics / Drivers. The tabs keep the date, agency and
survey-field filters and `embed=1`. An unknown survey key is a 404. The module bar (full mode)
has Surveys and Dictionaries.

- Filters: Date, Score, Topics, Sentiment, Search, Agency (imported surveys only) and one block
  per survey filter field (`fields[].filter != false`), on Reviews, Analytics and Drivers.
- Card meta line: imported surveys show Agency, Project, Inspector; native surveys show their
  first three filter fields (Support: Department · Agent · Category; `helpers/survey_meta_fields`).
- Analytics with a survey field filter: stat rows are kept per agency only, so `stats/range`
  with `props` computes the same numbers from the review and mention rows (`stats/live`,
  at most 20,000 reviews).
- **By agent** (Analytics, surveys with a field `agent`): `queries/analytics/by_field` — per
  agent responses, average, 1–5 split and negative mentions; sortable column headers
  (`aria-sort`); clicking a row (or the name) filters the page by that agent.

**New survey (CX-53).** `commands/surveys/new` (Build/Check/Execute over `surveys/create`):
name and rating question required; scale fixed at 1–5; low/high labels, optional comment
question, thank-you message; the fields start with Support Desk's defaults (department, agent,
category, priority, sla_met; all filters). The key comes from the name (`helpers/survey_key`:
lower case, hyphens, starts with a letter, "-2", "-3"… when taken). **Publish survey** saves it
live, **Save draft** as a draft. The preview shows the email's question and scale as typed.

**Hook `support_survey_options` (CX-53).** `lib/hooks/hook_support_survey_options.liquid`
returns `[{ id, name, status, closed }]`: live native surveys, and closed ones with
`closed: true` so Support Desk can warn a department still using one. Drafts and imported
surveys are never listed; with none it returns nil (no result).

**Survey invites (CX-60).** Support Desk fires the hook `support_survey_invite`
(`lib/hooks/hook_support_survey_invite.liquid` → `commands/surveys/invite`) with
`{ survey_id, external_id: <ticket id>, recipient: { email, name }, properties: { department,
agent, category, priority, sla_met }, context: { ticket_number, subject }, brand: { name } }`
(optional `host`, default the request's host; optional `days`, default 30) and gets
`{ valid, links: [{ score, url }], html, text, expires_at, errors }`. Only **live native** surveys
are sent (draft, closed, imported and unknown surveys are refused). The invite (recipient,
properties, context, brand) is stored in `cx_survey_invite`, one row per (survey, ticket): a new
invite for the same ticket updates it (same key, new expiry). The five links are
`https://<host>/cx/s/<token>?r=1` … `?r=5`, where `<token>` is `<payload>.<signature>`
(below). The HTML is inline-styled, uses links only (no form),
and escapes every text (greeting, ticket subject, question, labels); `text` is the plain-text
version. Support adds the header, branding and footer.

Token (opaque): `base64url(JSON { k: invite_key, x: expires unix })` (no padding), `.`, then the
HMAC SHA-256 of that payload (base64url, 43 characters) keyed with the constant
`CX_FEEDBACK_SURVEY_SECRET` (`helpers/survey_token/sign|verify|mac`). `invite_key` is a random
key of the `cx_survey_invite` row (kept when the ticket is invited again); the ticket id, survey
and email are never in the link, the page loads them from the invite. The signature is checked
before the payload is decoded, in constant time (the SHA-256 digests of both MACs are compared).
The secret is read only by `helpers/survey_token/secret` (`tests/ci-static.sh` rule 7) and never
printed. The installer creates it; to set it by hand (rotating it invalidates every link sent):

```bash
pos-cli constants set --name CX_FEEDBACK_SURVEY_SECRET --value "$(openssl rand -hex 32)" <env> > /dev/null
```

**Answer page (CX-61, S17).** `/cx/s/<token>` is public (no sign-in, no embed; layout
`cx_public`, branded "<brand name> · <department>"). `GET ?r=1..5` verifies the token (signature,
expiry, survey live and native) and saves the score through `commands/surveys/answer` →
`reviews/upsert` (source `support_desk`, external_id = ticket id, survey_id, score, the invite's
properties and context, channel `email_link`, answered_by_email, customer email and name; no
agency). One answer per ticket: later clicks and POSTs update it. Then the page shows the score
selected, an optional comment (≤ 2,000 characters, enforced server-side) and **Send feedback**;
the score buttons change the score. POST checks the authenticity token and the same signed
token, saves, and redirects (Send → thank-you state `?thanks=1`, score → `?changed=1`). Invalid
links get 404, expired links and closed surveys 410 (friendly pages), more than 20 requests a
minute per session (session counter) or per invite (`cx_survey_invite.rate_*`) 429. An answer that
cannot be saved (invalid score, comment over 2,000 characters) answers 422 with the form again; a
POST with a bad authenticity token answers 422 with a "session expired" state. Texts are in
`translations/en/survey_answer.yml`. Note: the router treats `.<signature>` as a format suffix,
so the pages read the token from the path, not `params.token`.

**Hook `cx_feedback_response_saved` (CX-61)**, fired by CX, implemented by Support Desk:
`{ survey_id, survey_name, external_id, score, comment, topics, url, answered_at }` on the first
save and on every change (`topics: null`), and again by the consumer
`cx_feedback_review_analysed/response_saved` once the answer is analysed, with
`topics: [{ name, sentiment }]` (support_desk answers only). `url` is the review in CX.

**Support starter topics (CX-54).** Once a native survey exists, Dictionaries and the Surveys
list offer to add Response speed, Problem solved, Communication, Knowledge, Outcome clarity
and Friendliness (`commands/topics/add_support_starter`). It runs once (setting
`support_starter_topics` records when and by whom); names already in the dictionary are
skipped. Dictionaries also shows "Used by: <surveys>" (every survey that is not a draft).

**Survey settings (CX-52).** `commands/surveys/settings` (Build/Check/Execute over
`surveys/update` and `surveys/set_status`): name and description; native surveys also edit
their question texts (question, low/high labels, comment question, thank-you text); origin
and scale (1–5) are read-only. Fields: one row per stored field, key read-only, label
(required, ≤ 80) and "Use as filter"; keys cannot be added or renamed here. Status Draft /
Live / Closed; Closed shows a warning that Support departments sending the survey will warn.
A native survey needs a rating question to be live. The **Ticket rules** section renders only
when Support Desk answers the hook `cx_feedback_ticket_options` (`helpers/integrations/support`);
see "Support Desk integration" below. Messages are in `translations/en/en.yml`.

**Surveys list.** `queries/surveys/all, totals: true` adds `totals` per survey
(`queries/surveys/totals`, from the `cx_stat_day` rows): `reviews`, `avg_score` (all time, the
same numbers as the survey's Reviews page with range "all"), `change_30d` (average of the last
30 days minus the 30 days before, one decimal; null when either is empty), `last_answer_at`,
`rules_count` (the survey's ticket rules; 0 without Support Desk) and the hook point
`departments` (`[]` until CX-62). A card
shows origin label, name, description, average, count, change, scale, rules, departments and
the last answer; Draft surveys show a Draft label and no numbers. The card is one link to the
survey's Reviews page (keyboard: Tab + Enter).

**Redirects (301, query string kept, including `review=` and `embed=1`)** to the default survey
(`settings.default_survey_id`): `/cx-feedback/reviews` → `…/surveys/<key>/reviews`; `/cx-feedback` → `/cx-feedback/surveys`;
`/cx-feedback/analytics` and `/analytics/drivers` → `…/drivers`; `/analytics/trends` → `…/analytics`;
`/cx-feedback/dictionary` → `/cx-feedback/dictionaries`. Old notification links keep working.

Every page works without JavaScript (GET forms, `<details>`, `<dialog>`); `pos-cx.js` swaps the
`[data-cx-swap]` regions and keeps the URL in step, so every view can be bookmarked.

**Embedding.** Add `?embed=1` to any page: no module bar, and the page posts
`{ type: 'cx:resize', height }` and `{ type: 'cx:url', url }` to a same-origin parent. Responses
send `X-Frame-Options: SAMEORIGIN`. Output is escaped in both host output modes (D-09).

**Filter options** come from `cx_facet` rows, kept up to date on every upsert and rebuilt after
an import (`commands/facets/rebuild`, queued by `import_finished`).

## Support Desk integration (iteration 3, CX-55 – CX-59)

CX and Support Desk (`pos-module-support`) never list each other in `pos-module.json`; each
installs alone and they talk only through core hooks (`modules/core/commands/hook/fire`). An
empty hook result means the other module is not installed. The hook names are the contract:

| Hook | Fired by → implemented by | Params → result |
|---|---|---|
| `cx_feedback_ticket_options` | CX → Support | none → `{ departments: [{id, name}], priorities: ["p0".."p3"], categories: [{key, label}], default_department_id }` (active records) |
| `cx_feedback_ticket_create` | CX → Support | `{ review, survey, department_id, priority, category, rule: {id, name} \| null, actor: {type, id, name} }` → `{ valid, ticket_id, number, status_label, status_category, url, errors }`; an existing ticket for the review is answered again |
| `support_ticket_link_changed` | Support → CX | `{ ticket_id, number, status_label, status_category, cx_review_id, url }` → none |
| `support_survey_options` | Support → CX | none → `[{ id, name, status, closed }]` (native surveys that are `live`, and `closed` ones with `closed: true`; drafts and imported surveys never), or nil when there is none |
| `support_survey_invite` | Support → CX | `{ survey_id, external_id (ticket id), recipient: {email, name}, properties: {department, agent, category, priority, sla_met}, context: {ticket_number, subject}, brand: {name} }` (+ optional `host`, `days`) → `{ valid, links: [{score, url}], html, text, expires_at, errors }`; only live native surveys |
| `cx_feedback_response_saved` | CX → Support | `{ survey_id, survey_name, external_id, score, comment, topics: [{name, sentiment}] \| null, url, answered_at }` → none; fired on the first save, on every change (`topics: null`) and again after analysis (with topics) |
| `support_contact_feedback` | Support → CX | `{ email }` → `{ average, count, last_at }` (average to one decimal, exact count, newest review time ISO 8601 UTC) across every survey, for a user `hook_cx_feedback_can_access` lets in (permission `cx_feedback.reviews.view`); nil otherwise, for a blank or invalid address, or when there are none |

`review` in `cx_feedback_ticket_create` is `{ id, score, score_max, comment, topics: [{name,
sentiment}], customer: {name, email}, agency (name), inspector, project_number, properties,
url, day }`; `survey` is `{ id, key, name }`. The review `url` is absolute when the setting
`app_url` (e.g. `https://host/app/backoffice`) is set, else it uses the request host.
`actor` is `{ type: "user", id, name }` for a person, or `{ type: "system", id: null, name: "CX
ticket rule <name>" }` with `rule: { id, name }` set when a ticket rule creates the
ticket. Support's answer is stored as the review's link; no answer gives the error "Support Desk
did not answer".

Implementations in this module: `lib/hooks/hook_support_survey_options.liquid`
(`queries/surveys/published`), `hook_support_survey_invite.liquid` (`commands/surveys/invite`),
`hook_support_ticket_link_changed.liquid` (`commands/tickets/update_link`) and
`hook_support_contact_feedback.liquid` (`queries/contacts/feedback`). Call sites:
`helpers/integrations/support` (`cx_feedback_ticket_options`),
`commands/tickets/create_for_review/execute` (`cx_feedback_ticket_create`),
`commands/surveys/answer/notify` (`cx_feedback_response_saved`).

**When the other module is absent.** CX without Support Desk: no Create ticket button, ticket
badge, Ticket filter or Ticket rules section; the rule editor answers 404; rules are not
evaluated; the Surveys list shows `rules_count` 0. Native surveys can still be created and
answered through invite links already sent, but nothing sends new invites. Support Desk without
CX: no Satisfaction survey part on the department form and no survey after close, no CX score
line in the requester panel and no tickets from reviews; the desk otherwise works as without the
integration.

**Turning it on.** Install both modules (each alone is fine), deploy, run this module's install
generator (creates `CX_FEEDBACK_SURVEY_SECRET` and runs the surveys migration), then: set
`app_url` when the CX pages live under a host prefix (`commands/settings/set`, key `app_url`);
optionally set Support's `cx_default_department_id`; create a native survey (Surveys › New survey,
Publish); in Support, Settings → Departments → edit a department → Satisfaction survey; add ticket
rules in the survey's settings.

**Options (CX-55).** `helpers/integrations/support` fires `cx_feedback_ticket_options` once per
request (memoised; `queries/support/ticket_options` delegates to it); Support fills
`default_department_id` from its setting `cx_default_department_id`. It returns null without
Support Desk, and then nothing ticket-related renders or runs: no Create ticket button, badge,
Ticket filter, dialog or Ticket rules section; rule editor pages answer 404; rules are not
evaluated. `hook_support_ticket_link_changed` updates the review's link
(`commands/tickets/update_link`, matched by review and ticket id). `hook_support_contact_feedback`
answers `queries/contacts/feedback` (reviews whose `customer_email` is the address, any survey)
only for a user CX lets in (`hook_cx_feedback_can_access`); nil otherwise or when there are none.

**Review → ticket (CX-57).** Table `cx_review_ticket` (review_id, survey_id, ticket_id,
ticket_number, status_label, status_category, rule_id, rule_name, url, created_by).
`commands/tickets/create_for_review` (Build/Check/Execute): checks Support's department /
priority / category, returns an existing link (`existing: true`) instead of creating a second
ticket, fires `cx_feedback_ticket_create`, checks again right before the write and stores the
link (`created_by` = user id, or `rule`). Two users racing end with one link; if both Support
calls ran, Support answers the same ticket (it dedupes by review id); a rare double row is read
earliest-first. Reviews cards read the links with `review_tickets/for_reviews` (one query per
page): badge "Ticket #N · <status>" (+ "· rule “name”"), green for status category
`solved`/`closed`, linking to the ticket (`target=_top`). Without a link: **Create ticket**
opens the dialog (Department default `default_department_id`, Priority default P1, Category,
Customer "Internal: no email to the customer", subject and tags preview), posted to
`POST /cx-feedback/surveys/:survey_key/tickets` (CSRF; `respond=json` or a redirect back). The
dialog needs JavaScript (`assets/pos-cx-tickets.js`). Filter **Ticket**: `ticket=yes|no`
(`helpers/review_filter` via `review_tickets/review_ids`).

**Ticket rules (CX-59).** Table `cx_ticket_rule` (survey_id, name, name_key, position, enabled,
filter JSON = the shared filter with `survey_id`, filter_sentence, department_id, priority,
category_key, created_by, updated_by). Commands `rules/save` (B/C/E; name required and unique in
the survey, case and spaces ignored), `rules/delete`, `rules/set_enabled`, `rules/reorder` (`id`
+ `up|down`, or `ids`). Survey settings lists the rules in run order with the "Reads as" line,
target, an Enabled switch, move up/down and Edit (`tickets/rules_list`; the switch and move
buttons post per-rule forms, no JS needed). Editor `/cx-feedback/surveys/:survey_key/rules/new`
and `/rules/:rule_id` (`queries/rules/editor`, POST same URL with `op=save|delete|enable|disable|up|down`):
the shared filter, "Would have matched N reviews in the last 30 days" (`queries/rules/match_count`,
live through `GET …/rule-count`), department / priority / category, name, Enabled, Delete with
confirmation. Evaluation (`commands/tickets/evaluate_rules`, consumers `ticket_rules` of
`cx_feedback_review_analysed` and `cx_feedback_review_analysis_failed`): skipped without Support
Desk, when the review has a link, is older than 7 days (imports) or the rule was saved after the
review was analysed; the first enabled rule by position whose filter matches
(`helpers/filters/match`; after a failed analysis topic rows never match) queues
`commands/tickets/rule_job` (background, max 3 attempts). A failure logs
`cx_feedback rule_ticket_failed` with the errors and is not retried.

**Testing without Support Desk.** The example app has stand-ins
`app/lib/hooks/hook_cx_feedback_ticket_options|_create.liquid` that answer only when a test turns
them on (`cx_test/tickets_support` in unit tests, cookie `cx_fake_support=1` in
`tests/e2e/95-tickets.spec.ts`), so the rest of the suite sees an instance without Support.

## Development

```bash
cp ../.pos .                         # or pos-cli env add
./tests/data/seed/seed.sh cx-dev --keep-data
npm run test:static                  # ci-static.sh
npm run test:unit -- cx-dev          # every Liquid unit test, one request each
npm run pw-tests                     # Playwright
```

Decisions: `backlog/decisions`. Live AI check (manual, ≤ 20 calls): upsert the comments in
`tests/fixtures/comments.json` on the dev instance and compare with `expected`.
