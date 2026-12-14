# Notifications module

`modules/notifications` delivers notifications in-app, by email and by push, lets each user choose their channels, and gives admins a panel to change texts and rules without a deploy. It also sends campaigns: one message to many users, now or on a schedule.

The module holds no application code. The application describes its notifications in files under `app/lib/notifications/`, and fires one by calling its trigger file.

- [What you get](#what-you-get)
- [Install](#install)
- [Describe your notifications](#describe-your-notifications)
- [Fire a notification](#fire-a-notification)
- [How a notification is delivered](#how-a-notification-is-delivered)
- [Campaigns](#campaigns)
- [Settings](#settings)
- [Constants](#constants)
- [Permissions](#permissions)
- [Pages and API](#pages-and-api)
- [Scheduled work](#scheduled-work)
- [Tables](#tables)
- [Changing the look](#changing-the-look)
- [Tests](#tests)

## What you get

- **Inbox:** in-app notifications with unread count, mark read, mark all read, and live updates over a websocket.
- **Email and push:**
  - Email goes through platformOS email; campaign email goes through SendGrid.
  - Push goes through `pos-module-push-notifications`.
- **User preferences:**
  - Each user turns email, push and SMS on or off per group of notifications.
  - Each group's email can come once a day as a summary.
- **Admin panel:**
  - Change a notification's texts per channel and language (rich-text editor, preview, test send).
  - Change who gets it on each channel.
  - Every change goes to a change log, and changes move between environments as an export file.
- **Delivery log:** every attempt to reach a user on a channel, with its status.
- **Quiet hours and priorities:** push is held overnight on the recipient's clock; low-priority groups default to the daily summary.
- **Campaigns:**
  - Audience picked from fields the application registers, or described in a sentence and turned into a filter by a language model.
  - Review before sending, test send, send now or schedule.
  - Sending in batches; pause, resume and cancel.
  - SendGrid delivery events and suppressions; one-click unsubscribe.
- **Two frontends:** ready-made Liquid pages, and a JSON API for applications that build their own screens.

SMS is a known channel that users can switch on and off, but the module does not send SMS yet.

## Install

The module depends on `core`, `user`, `common-styling` and `push_notifications` (see `pos-module.json`). For campaign audiences described with OpenAI, also install `openai`; it is optional.

1. Add the module to the project and deploy it with the rest of the application.
2. Grant the permissions (see [Permissions](#permissions)).
3. Add at least one trigger, one recipient resolver and its default texts (see [Describe your notifications](#describe-your-notifications)).
4. Run the daily jobs (see [Scheduled work](#scheduled-work)).
5. For campaigns, set the constants in [Constants](#constants), and point SendGrid's Event Webhook at the module (see [Campaigns](#campaigns)).

## Describe your notifications

Every definition is a Liquid file with YAML metadata. The module finds them by path, the way `core` finds event consumers. A file can live in the application (`app/lib/notifications/<kind>/<key>.liquid`) or in another module's `public/lib/notifications/<kind>/<key>.liquid`. The key is the path below `<kind>/`.

| Kind | Path | What it is |
|---|---|---|
| Trigger | `notifications/triggers/<key>.liquid` | One notification: its variables, recipients and default rules. The application calls it by its path; its body builds the payload and fires it. |
| Recipient resolver | `notifications/recipients/<key>.liquid` | Who gets it: returns people from the payload. |
| Attachment | `notifications/attachments/<key>.liquid` | Files an email carries, per recipient, such as a calendar file. Optional. |
| Group | `notifications/groups/<key>.liquid` | How triggers are grouped in user preferences, with default channels. Optional. |
| Default texts | `notifications/templates/<trigger>/<locale>.liquid` | The texts per channel. Data only, never rendered as Liquid. |
| Audience field | `notifications/audience/<key>.liquid` | A field campaigns can filter users by. |
| Settings | `notifications/settings.liquid` | The application's overrides of the module's [settings](#settings). Optional. |

### Trigger

```liquid
---
metadata:
  label: "Export ready"
  group: system
  priority: p2
  record_type: export
  variables:
    export.kind: required
    export.count: optional
    links_html: required html
  recipients: [user]
  default_rules:
    in_app: [user]
    email: [user]
    push: [user]
    sms: []
  required:
    email: [user]
---
{% doc %}
  Fired when an export's files are ready. Returns the result of
  modules/notifications/commands/fire.

  @param {string} export_id - The export
  @param {string} user_id - Who asked for it; the user resolver notifies them
  @param {string} kind - What was exported
  @param {number} [count] - How many rows it holds
  @param {object[]} links - The files: `[{ filename, url }]`, absolute URLs
  @param {string} [actor_user_id] - Who did what it is about, never notified
  @param {object} [definitions] - modules/notifications/helpers/definitions; loaded when blank
{% enddoc %}
{% liquid
  function user = 'queries/users/find', user_id: user_id
  capture links_html
    render 'notification_fragments/export_links', links: links
  endcapture
  assign payload = {
    "export": { "kind": kind, "count": count },
    "links_html": links_html,
    "user": { "id": user_id, "email": user.email },
    "url": "/exports",
    "record_id": export_id
  }

  function result = 'modules/notifications/commands/fire', key: 'export_ready', payload: payload, actor_user_id: actor_user_id, definitions: definitions, settings: null
  return result
%}
```

- `{% doc %}`: the trigger's params, one `@param` each, the same way a function file declares them. Types are `string`, `number`, `boolean`, `object`, `array`, `date`, `time`, or a list such as `object[]`; an optional param goes in `[brackets]`. Every trigger also takes `[actor_user_id]` and `[definitions]` and passes them on to `fire`.
- The body builds the payload from its params and ends with the `modules/notifications/commands/fire` call, with its own key written as a literal. To send nothing, pass `payload: null`; the trigger is skipped.
- `variables`: the placeholders texts may use, read from the payload.
  - `required` variables must not be blank.
  - `optional` ones may be; admins are told to give them a fallback.
  - `html` marks a variable whose value is HTML, such as a list of links.
  - `recipient.first_name`, `recipient.full_name`, `recipient.email` and `link` are always available.
- `recipients`: the resolvers an admin may choose from for this trigger.
- `default_rules`: per channel, the resolvers that get it until an admin changes the rule.
- `required` (optional): per channel, resolvers that always get it. Admins cannot remove them, and users cannot switch that channel off for the group.
- `attachments` (optional): the [attachments](#attachment) whose files the trigger's emails carry, for example `attachments: [inspection_calendar]`.
- `priority` (optional): `p1`, `p2` (default) or `p3`. `p1` email never waits for the daily summary. A group whose triggers are all `p3` defaults to the daily summary.
- `group`: the preference group (a group file's key).
- `record_type`: what the payload's `record_id` refers to; stored with the in-app notification.
- The payload's `url` is where in-app and push notifications link to, and the email button.

### Recipient resolver

```liquid
---
metadata:
  label: "The inspection's client"
  description: "The client who booked the inspection; by email only when they have no account."
  needs: [inspection.client_id, inspection.client_email]
---
{% liquid
  assign recipients = []
  assign inspection = payload.inspection
  if inspection.client_id != blank or inspection.client_email != blank
    assign client = { "user_id": inspection.client_id, "email": inspection.client_email, "first_name": inspection.client, "full_name": inspection.client }
    assign recipients << client
  endif
  return recipients
%}
```

It gets the trigger's `payload` and returns `[{ user_id, email, first_name, full_name }]`; they fill `{{ recipient.first_name }}` and `{{ recipient.full_name }}` (a resolver that returns only `name` gets it as both). A person without `user_id` can only get email. People found by several resolvers are merged by user id, else by email. `needs` documents the payload keys it reads. The admin panel shows `label` and `description`.

### Attachment

```liquid
---
metadata:
  label: "Inspection calendar file"
---
{% liquid
  assign inspection = payload.inspection
  if recipient.user_id == blank or recipient.user_id != inspection.client_id
    return null
  endif
  assign url = 'https://' | append: payload.host | append: '/inspections/' | append: inspection.id | append: '/calendar.ics?token=...'
  assign files = {}
  assign files['inspection.ics'] = { "url": url }
  return files
%}
```

For each email a trigger sends at once, the module calls the trigger's attachments with the `payload` and the email's `recipient` (`{ user_id, email, first_name, full_name }`). Each returns `{ "<file name>": { "url": "<absolute URL>" } }`, or nothing for a recipient who should get no file. Emails held for the daily summary carry no files.

The platform downloads each URL when it sends the email, without signing in, so the URL must be public or carry its own token. The file name's extension sets the file type. If a file cannot be downloaded, the email is not sent, so keep the URL answering for as long as emails can name it.

### Group

```liquid
---
metadata:
  label: "Announcements"
  position: 9
  roles: [client, agency, inspector, admin]
  defaults:
    email: true
    push: true
    sms: false
---
```

- `position` orders groups in the preferences screen.
- `roles` limits who sees the group there (superadmins see all).
- `defaults` are the channels a user gets until they choose; groups without a file use `settings.group_defaults`.

### Default texts

```liquid
---
metadata:
  in_app:
    title: 'Your {{ export.kind }} export is ready'
    body: 'Your {{ export.kind }} export holds {{ export.count }} rows.'
  email:
    subject: 'Your {{ export.kind }} export is ready'
    heading: 'Your export is ready'
    button: 'Open'
    body: |-
      <p>Hi {{ recipient.first_name }},</p>
      {{ links_html }}
---
```

Texts are never rendered as Liquid: the module only replaces `{{ variable }}` placeholders, and `{{ variable | default: 'text' }}` for a fallback. Bodies are HTML, cleaned with the channel's allowlist (`settings.allowlists`). Push uses the in-app texts unless it has its own; an email without a body sends a short notice with the in-app text. Admins' texts, saved in the panel, take precedence over these files.

### Audience field (campaigns)

```liquid
---
metadata:
  label: "Role"
  description: "Users who have any of the chosen roles."
  operators: [in]
  values:
    - { value: client, label: "Clients" }
    - { value: admin, label: "Admins" }
---
{% liquid
  # return the ids of the users matching value (an array)
%}
```

The body gets `operator` and `value` (an array of the chosen values) and returns user ids. A campaign's user must match every field the admin uses.

### Settings file

```liquid
---
metadata:
  campaign_batch_size: 200
---
{% liquid
  function app_settings = 'queries/app_settings/find'
  assign settings = { "time_zone": app_settings.timezone }
  return settings
%}
```

The metadata overrides the module's defaults; what the body returns overrides them again, for values the application keeps in its own data.

## Fire a notification

```liquid
function result = 'notifications/triggers/export_ready', export_id: export.id, user_id: user.id, kind: 'inspections', count: null, links: links, actor_user_id: current_user_id, definitions: null
```

Call the trigger file by its path with named arguments. Pass every param it declares, `null` for an optional one you do not use. `platformos-check` reads the trigger's `{% doc %}` at every call: a missing required argument is an error, an unknown argument or a literal of the wrong type a warning.

The trigger builds the payload and hands it to `modules/notifications/commands/fire`, which checks it against the trigger's variables, finds the recipients and sends on every channel they get. `actor_user_id` (the user who did what the notification is about) is never notified. A `null` payload skips the trigger: valid, `skipped: true`, nothing sent. `fire` refuses an unknown key, a payload without a declared variable's key, and a blank required variable: the call is logged and returns `valid: false` with `errors`; nothing is sent. Call the trigger from a background job when the request should not wait for email and push.

## How a notification is delivered

For each recipient and channel:

1. **Rules.** The admin's rule for the channel names resolvers; otherwise `default_rules` does. `required` resolvers are always added.
2. **Preferences.** In-app is always on. For email, push and SMS, the module uses the user's choice for the trigger's group, else the group's default. A channel `required` for the recipient is sent anyway. A channel the user cannot get is skipped: email without an address, push without a subscribed device.
3. **Sending.**
   - In-app is stored and announced to the user's open app over the websocket.
   - Email waits for the daily summary when the user chose it for the group, unless the trigger is `p1` or required for them. Email sent at once carries the files of the trigger's [attachments](#attachment).
   - Push during quiet hours is held until they end, on the recipient's clock.
4. **Logging.** Every attempt goes to the delivery log with its status:
   - `stored`, `queued`, `sent`, `held`, `digest` or `failed`;
   - for campaign email, also `delivered`, `opened`, `clicked`, `bounced`, `complained` and `unsubscribed`.

## Campaigns

A campaign is one message for in-app, email and push, sent to the users an audience filter matches.

1. **Write.**
   - Name (`title`), channels, and for each channel its texts and action URL (`texts.<channel>.url`: where in-app and push open, and where the layout email's button leads). A campaign saved with the older single `texts.url` still uses it for every channel without its own.
   - Placeholders: `{{ recipient.first_name }}`, `{{ recipient.full_name }}` and `{{ recipient.email }}`.
   - Audience: conditions a user must all match. Each is either a registered audience field, or a condition on the application's data (see [Conditions on the data](#conditions-on-the-data)).
   - With a language model set up (see `audience_llm` in [Settings](#settings)), the admin can describe the audience in a sentence and get the conditions proposed. The model gets the sentence, the field names, operators and values, and every table with its properties and types; it never sees record data. The proposal is checked like any audience, and the admin sees the model's assumptions and who it matches before saving. The sentence is stored, but sending uses only the conditions.
2. **Review.** Who the audience matches is worked out in a background job (an audience run), so no page waits: the count, how many get it on each channel after their preferences and suppressions, how many get nothing, and every matched user, 25 a page. Then a test send to the admin.
3. **Send now or schedule** at a date, time and time zone.
   - A delayed background job resolves the audience at send time.
   - It splits the users into batches of `campaign_batch_size` (at most 500), each sent by its own job.
   - A user and channel the campaign already reached are skipped, so a retried job never sends twice.
4. **Pause, resume or cancel** while it is scheduled or sending.
5. **Duplicate** any campaign into a new draft: its name plus " (copy)", channels, texts and audience, without the schedule.

### Imported lists

Instead of conditions, the audience can be a CSV file (`audience_csv`, `audience_list_mode`, `audience_file_name` on save):
- one row per person; a header row names the columns: `email` (or `e-mail`, `email address`), `user_id` (or `user id`, `id`), `first_name` (or `first name`, `firstname`), `last_name` (or `last name`, `lastname`, `surname`) and `name` (or `full_name`, `full name`, the whole name); without one, the first column is the address (or, matched to users, a user id when it has no `@`), the second the first name and the third the last name;
- each row keeps `first_name` (the first-name column, else the name column) and `full_name` (the name column, else first and last name joined with a space, else the first name), used for `{{ recipient.first_name }}` and `{{ recipient.full_name }}` when the list is used as it is;
- at most 10,000 rows; addresses are lowercased; rows without what they need and repeated rows are skipped, and the first 50 are kept with the reason;
- `users`: each row is matched to a user by address or id when the campaign is sent; their preferences apply, and rows that match nobody get nothing (an audience run counts and lists them);
- `emails`: every address gets the email as it is, also without an account; only the email channel can be chosen, user preferences do not apply (there is no user), and suppressed addresses (unsubscribed, bounced, spam reports) are skipped. The unsubscribe link suppresses the address.

The list is stored in the campaign's audience as `{ list: { mode, file_name, rows, total_rows, skipped_count, skipped } }`. The API leaves the rows out of its responses (`row_count` instead); to keep the saved list, possibly in another mode, save `audience: { list: { keep: true, mode } }` without a new file. An audience run of a saved list takes the same `keep` audience with the campaign's id.

Campaigns use the group `settings.campaign_group` (`campaigns`). Give it a group file, so users see it in their preferences.

### Combining conditions: and / or

An audience is `{ "all": [conditions] }` (a user must match every condition) or `{ "any": [conditions] }` (at least one). A condition can itself be a group, `{ "type": "group", "match": "all" | "any", "conditions": [...] }`, nested at most two levels. For example, clients who created a project or left a review:

```json
{ "all": [
  { "field": "role", "operator": "in", "value": ["client"] },
  { "type": "group", "match": "any", "conditions": [
    { "type": "records", "table": "project", "user_property": "client_id", "match": "any", "min_count": 1, "filters": [] },
    { "type": "records", "table": "review", "user_property": "client_id", "match": "any", "min_count": 1, "filters": [] }
  ] }
] }
```

The language model can produce groups from a sentence. The module's Liquid editor takes the conditions on the data as JSON; a frontend of your own can build any of these shapes through the JSON API.

### Conditions on the data

A condition on the data selects users by records of any table on the instance, with no declaration in the application:

```json
{
  "type": "records",
  "table": "review",
  "user_property": "client_id",
  "match": "any",
  "min_count": 1,
  "filters": [{ "property": "rating", "operator": "eq", "value": "1", "values": [], "value_kind": "literal" }]
}
```

- `user_property` is the property of the table that holds the user's id.
- `match`:
  - `any`: at least one matching record;
  - `none`: no matching record, among all users;
  - `at_least`: `min_count` matching records or more.
- Filter operators depend on the property type (`modules/notifications/helpers/audience/operators`):
  - `eq`, `not_eq`, `in`, `not_in`;
  - `gt`, `gte`, `lt`, `lte`;
  - `contains`;
  - `exists`, `not_exists`;
  - `includes_any` and `includes_all` for arrays.
- `value_kind: days_ago` makes the value a number of days before the evaluation, for date ranges.

Every condition is checked against the instance's tables before it runs: the table, the properties, the operator for the property's type, and the value's type. It then runs through one fixed, read-only records query (`graphql/records/search.graphql`) with the table and filters passed as variables, so no query text from an admin or a model is ever executed. Only ids of users who still exist are counted.

Who an audience matches is worked out by an audience run (`notification_audience_run`), a background job started from the editor, the review or a description. A run that the database refuses ends as `failed` with the error. The daily purge deletes runs older than 7 days.

### Campaign email

Campaign email goes through SendGrid, one API request per batch. Each recipient gets their first name, full name and email filled in (SendGrid substitutions `%recipient_first_name%`, `%recipient_full_name%`, `%recipient_email%`), a signed unsubscribe link, the `List-Unsubscribe` and `List-Unsubscribe-Post` headers (one-click unsubscribe), and the sender's postal address in the footer.

**Before email can go out**, set:
- `modules/notifications/SENDGRID_API_KEY`: a key with the Mail Send permission (the module calls no other SendGrid API);
- `modules/notifications/CAMPAIGN_FROM`: a verified sender (otherwise `settings.from` is used);
- `modules/notifications/POSTAL_ADDRESS`;
- `modules/notifications/SIGNING_SECRET`: a long random string, different on every environment (it signs the unsubscribe links and makes the webhook token).

In SendGrid, authenticate the sender's domain (SPF and DKIM) and add an Event Webhook for each environment (below).

Without the postal address or the signing secret, scheduling a campaign with email is refused. With `sendgrid_sandbox: true`, SendGrid checks requests and delivers nothing; the address is then not required.

**Your own HTML.** Instead of the shared layout (heading, text and button), an email can be the admin's own full HTML document (`texts.email.format: "html"`, `texts.email.html`), pasted or loaded from an `.html` file. It is the customer's content, sent through the customer's SendGrid account, so it is stored and sent exactly as written:
- it is not sanitized or checked; scripts, styles and external images stay;
- it is never rendered as Liquid; only the placeholders `{{ recipient.first_name }}`, `{{ recipient.full_name }}`, `{{ recipient.email }}` and `{{ unsubscribe_url }}` are replaced, and any other `{{ … }}` placeholder is refused when saving;
- `texts.email.text` is its plain-text version; when blank, it is made from the HTML without its head, styles and scripts. The text still ends with the unsubscribe link and the postal address;
- without `{{ unsubscribe_url }}` it is saved with a warning, and the `List-Unsubscribe` headers are still sent;
- both editors preview it in an `<iframe sandbox>`, so its scripts never run in the admin's session.

**Unsubscribe.** The link opens `/notifications/unsubscribe`, which only asks. The button, or a mail app's one-click POST to the same URL, turns off the user's email for the campaigns group; an address without a user is suppressed. The link is protected by its signature, so the POST has no CSRF check.

**Delivery events.** In SendGrid, under Settings > Mail Settings > Event Webhook, add a webhook for each environment, with all event types, at the URL:

```
https://<your host>/api/notifications/v1/sendgrid/events?token=<token>
```

`<token>` is the HMAC of `sendgrid-events` with `SIGNING_SECRET`:

```liquid
{{ 'sendgrid-events' | compute_hmac: context.constants['modules/notifications/SIGNING_SECRET'] }}
```

The admin pages do not show this URL. Print the whole URL for an environment with:

```sh
pos-cli exec liquid <env> "https://{{ context.location.host }}/api/notifications/v1/sendgrid/events?token={{ 'sendgrid-events' | compute_hmac: context.constants['modules/notifications/SIGNING_SECRET'] }}"
```

The token is a secret: anyone with the URL can post events. Changing `SIGNING_SECRET` changes it (and invalidates every sent unsubscribe link), so the webhook must then be updated.

Events move a delivery forward (delivered, opened, clicked) or to a final status (failed, bounced, unsubscribed, complained), never back. Bounces, spam reports and unsubscribes add the address to the suppression list, which every campaign checks before sending.

**Opens and clicks.** Campaign email is sent with SendGrid's open and click tracking on (click tracking routes links through SendGrid's tracking domain); trigger notification emails keep the account's own settings. A delivery keeps its first open (a click counts as one) and first click (`opened_at`, `clicked_at`) whatever its status becomes, so a campaign's email results (`email_funnel`: sent, delivered, opened, clicked) count each email once. Each email's `custom_args` carry the delivery, the campaign and the site (`base_url`); when several environments share one SendGrid account, each environment needs its own Event Webhook, and events for another site are ignored.

## Settings

`modules/notifications/helpers/settings` returns these. Override them in [the settings file](#settings-file).

| Setting | Default | What it does |
|---|---|---|
| `default_locale` | `en` | Texts fall back to this language. |
| `channels` | `in_app, email, push, sms` | Known channels, in delivery order. |
| `group_defaults` | email and push on, SMS off | Channels for groups without a file. |
| `from` | the user module's `from_email` | Sender of notification email. |
| `email_layout` | `null` (core's mailer) | Layout of notification email. |
| `email_partial` | `modules/notifications/emails/notification` | Body partial of notification email. |
| `base_url` | `https://<host>` | Prefix of relative links in email. |
| `websocket_channel` | `updates` | Channel of the live inbox updates. |
| `purge_after_days` | `90` | Read notifications are deleted after this many days. |
| `allowlists` | see the helper | Allowed HTML per channel: `email`, `in_app`. |
| `time_zone` | `UTC` | Recipients' time zone when they have none. |
| `quiet_hours` | `21:00` to `08:00` | Push is held in this window; `null` for none. |
| `campaign_group` | `campaigns` | Preference group of campaigns. |
| `campaign_channels` | `in_app, email, push` | Channels a campaign can use. |
| `campaign_batch_size` | `250` | Recipients per sending job (at most 500). |
| `sendgrid_sandbox` | `false` | SendGrid checks campaign email without delivering it. |
| `campaign_from` | `CAMPAIGN_FROM`, else `from` | Sender of campaign email. |
| `postal_address` | `POSTAL_ADDRESS` | Footer of campaign email. |
| `audience_llm` | the first key set | `anthropic` or `openai`. The application's choice is used when its key is set; otherwise whichever key is set, Anthropic first. `null` hides the feature. |

## Constants

| Constant | Needed for |
|---|---|
| `modules/notifications/SENDGRID_API_KEY` | Campaign email. |
| `modules/notifications/CAMPAIGN_FROM` | Campaign sender, a SendGrid verified sender or authenticated domain. |
| `modules/notifications/POSTAL_ADDRESS` | Campaign email footer; email is refused without it (except in sandbox mode). |
| `modules/notifications/SIGNING_SECRET` | Unsubscribe links and the SendGrid webhook token; a different value on every environment. |
| `modules/notifications/ANTHROPIC_API_KEY` | Describing an audience with Anthropic Claude. Optional. |
| `modules/openai/OPENAI_SECRET_TOKEN` | Describing an audience with OpenAI, through `pos-module-openai`. Optional. |

Push needs `pos-module-push-notifications` configured (its VAPID keys).

## Permissions

The pages and the API check these with the user module's `can_do`:

| Permission | Who | Allows |
|---|---|---|
| `notifications.view_own` | every signed-in user | Their inbox: list, mark read. |
| `notification_preferences.manage` | every signed-in user | Their channel choices and push devices. |
| `notifications.manage` | superadmins | Texts, rules, change log, export and import, delivery log. |
| `notifications.campaigns` | superadmins | Campaigns. |

Add them in the application's `role_permissions` (an override of the user module's `app/modules/user/public/lib/queries/role_permissions/permissions.liquid`; the example application in pos-module-notifications shows one). A permission granted to no role is still held by superadmins.

## Pages and API

### Liquid pages

| Path | What |
|---|---|
| `/notifications` | Inbox. |
| `/notifications/preferences` | Channel choices per group. |
| `/notifications/unsubscribe` | Campaign unsubscribe link. |
| `/notifications/admin` | Notifications and their texts and rules. |
| `/notifications/admin/deliveries` | Delivery log. |
| `/notifications/admin/campaigns` | Campaigns. |
| `/notifications/admin/changes` | Change log. |
| `/notifications/admin/transfer` | Export and import. |

### JSON API

All under `/api/notifications/v1`. Writes need the CSRF token (`X-CSRF-Token`). A guest gets 401; a user without the permission gets 403. Invalid input returns 400 with `{ valid: false, errors: { field: [messages] } }`; most successful responses put the object under `model`.

| Method and path | What |
|---|---|
| `GET inbox`, `GET inbox/unread_count`, `PUT inbox/:id/read`, `PUT inbox/read_all` | The user's inbox. |
| `GET preferences`, `PUT preferences` | The user's channel choices and daily summaries. |
| `GET push_subscriptions`, `POST push_subscriptions`, `DELETE push_subscriptions/:id` | The user's push devices. |
| `GET admin/triggers`, `GET admin/triggers/:key` | Notifications, one with its rules and texts. |
| `POST admin/rules`, `POST admin/rules/reset` | Save or reset a rule. |
| `POST admin/templates`, `POST admin/templates/reset`, `POST admin/templates/preview`, `POST admin/templates/test_send` | Texts. |
| `GET admin/changes` | Change log. |
| `GET admin/export`, `POST admin/import` | Export and import. |
| `GET admin/deliveries` | Delivery log. |
| `GET admin/campaign_options` | What the campaign editor offers (channels, audience fields, `audience_llm`, whether email can go out). |
| `POST admin/campaign_audience` | Conditions proposed from a sentence, with the assumptions and an audience run started for them; saves nothing. |
| `GET admin/audience_schema` | The tables and properties conditions can use, and the operators per property type. |
| `POST admin/audience_runs`, `GET admin/audience_runs/:id?page=` | Start working out who an audience matches; read the run (state, counts, a page of matched users). |
| `GET admin/campaigns`, `POST admin/campaigns` | List, create a draft. |
| `GET admin/campaigns/:id`, `POST admin/campaigns/:id` | One with its delivery totals and email results (`email_funnel`); update a draft. |
| `POST admin/campaigns/:id/duplicate` | Copy it into a new draft. |
| `POST admin/campaigns/:id/schedule` | `schedule[when]` (`now` or `later`), `date`, `time`, `time_zone`. |
| `POST admin/campaigns/:id/state` | `change`: `pause`, `resume` or `cancel`. |
| `POST admin/campaigns/:id/test_send` | Send the campaign to the current admin. |
| `POST sendgrid/events?token=` | SendGrid Event Webhook. |

The live inbox updates arrive on the websocket channel `settings.websocket_channel`, in the room of the user's id: `notification` with `{ notification, unread_count }`, or `notifications_unread_count` with `{ unread_count }`.

## Scheduled work

Call these once a day, for example from the application's daily job:

```liquid
function _ = 'modules/notifications/commands/notifications/purge'
function _ = 'modules/notifications/commands/digest/send'
```

- `purge` deletes notifications read more than `purge_after_days` ago, and audience runs older than 7 days.
- `digest/send` sends each user one email with what waited for their daily summary.

Held push and campaign batches run as background jobs. Check how many jobs the instance runs at once before raising `campaign_batch_size`.

## Tables

| Table | Holds |
|---|---|
| `notification` | In-app notifications. |
| `notification_preference` | Users' channel and daily-summary choices. |
| `notification_rule` | Admins' rules (who gets a trigger on a channel). |
| `notification_template` | Admins' texts. |
| `notification_change` | Change log of rules and texts. |
| `notification_delivery` | Delivery log. |
| `notification_campaign`, `notification_campaign_batch` | Campaigns and their sending batches. |
| `notification_suppression` | Addresses campaign email is not sent to. |
| `notification_audience_run` | Who an audience matched, worked out in the background; kept 7 days. |

All tables are prefixed `modules/notifications/`.

## Changing the look

- The Liquid pages use `common-styling`.
- Override the layouts to change the frame:
  - `modules/notifications/application` (inbox, preferences, unsubscribe);
  - `modules/notifications/admin` (admin pages).
- Override a partial to change one part, for example `modules/notifications/inbox`, `modules/notifications/preferences` or `modules/notifications/admin/campaign`.
- Email bodies are the partials `modules/notifications/emails/notification`, `modules/notifications/emails/digest` and `modules/notifications/emails/campaign`. Change the notification one with `settings.email_partial`.
- UI texts are the translations `modules/notifications/ui.*` and `modules/notifications/email.*`.

## Tests

The tests are in `public/lib/tests/` and use the `tests` module. Run one on an instance:

```
https://<your host>/_tests/run.js?name=modules/notifications/tests/campaigns_test
```

Tests that write data run in a transaction and roll it back. `campaigns_test` sends to SendGrid in sandbox mode, so it needs a working `SENDGRID_API_KEY`.
