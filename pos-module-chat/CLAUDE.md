# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

This is the **pos-module-chat** module. The monorepo-wide conventions (command pattern, hooks, events, RBAC, module override system, naming) are documented in `../CLAUDE.md` — read that for the shared platformOS patterns. This file covers only what is specific to the chat module.

## What this module does

Real-time bi-directional chat over WebSockets (Rails Action Cable). The `@rails/actioncable` client is vendored at `assets/js/vendor/actioncable-<version>.esm.js` (its header says how to update it), not loaded from a CDN. Depends on `core`, `user`, `common-styling`, `push_notifications` (see `pos-module.json`). Profile module is also expected at runtime (participants are profiles).

The distributed part is `modules/chat/` only. `app/` is a non-distributed example app (permissions overwrite, layout wiring) and `tests/` is the E2E suite — neither ships when a consumer runs `pos-cli modules install chat`.

## Distinctive architecture (read before editing)

### Business logic lives under `public/lib/`

Commands, queries, events, and consumers all follow the conventional layout described in the root CLAUDE.md:

- Commands: `modules/chat/public/lib/commands/<resource>/<action>.liquid` (+ `build.liquid`/`check.liquid` subdirs)
- Queries: `modules/chat/public/lib/queries/<resource>/<...>.liquid`
- Events: `modules/chat/public/lib/events/`
- Consumers: `modules/chat/public/lib/consumers/`

They are invoked with the path relative to `public/lib/` (the `lib/` prefix is dropped):

```liquid
function conversation = 'modules/chat/commands/conversations/find_or_create', object: object, current_profile: current_profile
function conversations = 'modules/chat/queries/conversations/search_by_participant', participant_id: current_profile.id, limit: 20, read: null, before: null
```

### WebSocket channel handlers

Action Cable channel actions are Liquid partials at `views/partials/channels/<channel>/<action>.liquid`. The channel is `conversate`:

- `channels/conversate/subscribed.liquid` — authorization gate: echoes `'true'`/`'false'` depending on whether `current_profile` is a participant of `room_id` (the conversation id). Returning `false` makes Action Cable reject the subscription.
- `channels/conversate/receive.liquid` — handles an incoming message: re-verifies participation, creates the message via the command (the body is stored as typed — escaping happens at render time, as plain text with newlines turned into `<br>`: each line printed via auto-escaping `{{ }}` in `message.liquid`; never store it pre-escaped, don't use `markdown`, and never `html_safe` user text — on platformOS it *unescapes*), broadcasts it to the room rendered by `message.liquid` (`{ html, preview }` - no raw text or media, so nothing on the client renders a message from data), and marks the conversation unread for the recipient (which also sets its `last_message_at`) - `messages/create` does that when given the `conversation`, before publishing `chat_message_created`, so the consumers see the new read state. If the current user isn't a participant of the room's conversation, the message is dropped (logged as `not a participant, message dropped`) - `subscribed` normally rejects such a subscription already. It also doubles as the mark-read ping: when the payload carries `mark_read: true` (sent by `pos-chat.js` when the channel connects and whenever it renders a live message, only while the tab is visible — the inbox page itself never marks read, see below), it marks the current participant read instead of creating a message, and echoes `"false"` to suppress the default rebroadcast-to-room. This is what the debounced push notification (see Events below) checks against.

  `receive` is the *only* action `WebNotificationsChannel` (the Ruby ActionCable channel backing this) dispatches to — `subscribed` is a lifecycle callback, not a `perform`-able action. A custom action name (e.g. a client calling `.perform('mark_read')`) is silently dropped server-side since no such method exists on the channel; that's why mark-read piggybacks on `receive` via a payload flag instead of being its own partial.

Both handlers independently check the `chat.inbox` permission and then participation — do not assume `subscribed` authorization carries into `receive`.

### Client JS

`assets/js/pos-chat.js` is the main client (subscription, send, infinite-scroll pagination). **Messages are rendered only on the server, by `partials/message.liquid`** - the inbox and `messages.frame` (older messages, `before` = the oldest `data-id` shown; the `<ul data-has-next-page>` it returns says whether there are more) go through `partials/messages.liquid` (authored class + the 7-minute timestamp grouping, `timeGroupThreshold` in pos-chat.js is the same), and live messages arrive as HTML from `receive.liquid`. The same live HTML goes to both participants, so it's rendered without `pos-chat-message-authored`; `messageFromHtml` adds it by `data-autor-id`. The client only places messages (by `<time datetime>`) and hides/shows timestamps at the boundaries - don't reintroduce client-side templates. It is **not** bundled and needs no import map. It's loaded the way common-styling's `init` loads its modules: an inline script in `partials/inbox.liquid` does `import()` of `pos-chat-consumer.js` and `pos-chat.js` by `asset_url` on `DOMContentLoaded`, then starts the chat with `new window.pos.modules.chat({ inbox, consumer })`. `pos-chat.js` has no imports of its own and registers itself on `window.pos.modules`. Assets are cached for years keyed on the full URL, so any file whose content changes between releases has to be loaded by its `asset_url`. Files that never change at a given path, like the vendored Action Cable client, have the version in their file name and are imported relatively. The inbox also imports and starts `pos-chat-notifications.js` (only the first `start()` does anything, so a layout rendering `notifications/init` too is fine): `pos-chat.js` keeps the sidebar live by reloading it from `conversations.frame` (as many cards as are shown, up to 50, with `conversation_id` to mark the open one; debounced, one at a time, never during "load more") on `notifications.onMessage` (every tab - `pos-chat:message` itself fires in one tab only, picked over a `BroadcastChannel` claim, see the header of `pos-chat-notifications.js`) for any conversation but the open one, and on a changed `pos-chat:unread` (read elsewhere). A message in the open conversation (either side's, coming over `conversate`) doesn't reload the list: `conversations.updateOpenCard` sets the card's text (`preview`, which `receive.liquid` adds to the broadcast, made by `queries/messages/preview` like the server-rendered card) and time, and moves it to the top of the read ones - the order `search_by_participant` sorts by, so keep the two in step. It falls back to a reload when the server has to say where the card goes (tab hidden, so the conversation is unread; card not loaded or still a draft; the read ones not loaded yet). A started conversation's card (`li[data-conversation-id]`) replaces the draft card. Its requests go through `module.request` (a `fetch` that gives up after `requestTimeout`, 30 s, via `AbortController`): each kind runs one at a time, so a request that never answered would block it for good. A search replaced by a newer one (or cleared) is aborted, as is a read of the unread count in `pos-chat-notifications.js` replaced by a newer one. The client reads `window.pos.profile` (only its `id`, to tell the user's own messages from the others - `inbox.liquid` exposes nothing else of the profile), `window.pos.csrfToken`, and `window.pos.translations.chat`.

## Data model (`public/schema/`)

- `conversation`: `participant_ids` (array), `participant_read_ids` (array), `last_message_at` (datetime), `kind` (`group` for a group conversation; **not set at all** for a conversation between two people - the existing rows have none, so direct lookups filter `kind exists: false`, never `value: "direct"`). Read-state is tracked by adding/removing a participant id from `participant_read_ids` (see the `mark_read` / `mark_unread` commands). `last_message_at` is set by `mark_unread` with every new message (and by a migration for older conversations); a conversation without it has no message yet and isn't listed.

The conversations list (`queries/conversations/search_by_participant`, used by the inbox and `conversations.frame`) shows unread ones first, then read ones, each newest first. Both groups are queried and sorted in the database (`not_array_contains` / `array_contains` on `participant_read_ids`, sorted by `last_message_at`), and paged by cursor (`read` + `before` = the group and `last_message_at` of the last one shown, returned as `next_read` / `next_before`), since opening a conversation moves it between the groups and would shift numbered pages. The participants' profiles of a whole page are fetched with one query (`queries/participants/profiles`: the `modules/user/profiles/search` GraphQL with `ids`, slugs added as `profiles/find` does - also used for a single conversation's participants, the contact check and the consumers' recipients; don't reintroduce a `profiles/find` per participant, a group can have 50), and the attachment types for files-only previews in one `uploads/types_by_ids` query - not per conversation.
- `uploads`: `conversation_id`, `uploader_id`, `upload` (private file), `metadata` (type, name, size and image dimensions as reported by the client). The file size limit (10 MB) is the upload property's `content_length` option, which platformOS puts into the presigned policy, so S3 refuses larger files; `uploads/create/check` only checks the reported size, for a readable error. Each file is presigned on its own (`GET /api/chat/uploads/presign`, the uploader's `presign_url`): a presign's key is `<uuid>/${filename}`, so with one per page, files with the same name sent from one page view would get the same key and the later would replace the earlier. The inbox still renders a presign as `presigned_upload`, used only by a host's own overwrite of common-styling's `forms/upload` that lacks `presign_url`.
- `conversation_lock`: a single row with a `token` that changes on every update - only its row lock matters (see Who can find and message whom).
- `message`: `conversation_id`, `message`, **`autor_id`** (note: the field is spelled "autor", not "author" — match it exactly in queries, commands, and JS).

## Endpoints

| Method | Slug | Page file | Purpose |
|---|---|---|---|
| GET | `/inbox` | `views/pages/inbox.liquid` | Renders inbox; accepts `conversation_id`, or `to_uuid` (opens the chat with that profile, empty if it doesn't exist yet), or `to_uuids[]` (several people - their group, or an empty one created with its first message), and `new` (the "New conversation" picker in the header, see Group conversations) |
| POST | `/api/chat/conversations` | `views/pages/api/conversations/create.json.liquid` | Starts the conversation with `to_uuid` (or returns the existing one); called by `pos-chat.js` on the first message or attachment |
| GET | `/messages.frame` | `views/pages/messages.frame.liquid` | Older messages as HTML (`conversation_id`, `before` = the oldest message id shown, `per_page`), rendered like the inbox's. Sorted by id, like the messages the inbox renders, which carry it as `data-id` |
| GET | `/conversations.frame`, `/search.frame` | `views/pages/*.frame.liquid` | The sidebar's conversations and the people search, as HTML (`search.frame?mode=pick`: results as buttons for the picker) |
| GET | `/api/chat/notifications.json` | `views/pages/api/notifications/show.json.liquid` | The current user's unread counters (`queries/notifications/unread`), read by `pos-chat-notifications.js` each time it connects, as Action Cable doesn't replay what was missed |
| GET | `/api/chat/uploads/presign.json` | `views/pages/api/uploads/presign.json.liquid` | A fresh presigned upload, requested by the uploader before each file (only reads - the file is attached to a conversation by `POST /api/chat/uploads`, which checks participation) |
| POST | `/api/chat/uploads` | `views/pages/api/uploads/create.json.liquid` | Saves the upload record of a file uploaded to S3 (`conversation_id`, `upload`, `metadata`) |
| POST | `/api/chat/groups` | `views/pages/api/groups/create.json.liquid` | Starts a group (`participant_uuids`) - needs `chat.groups.create` too |
| POST | `/api/chat/groups/participants` | `views/pages/api/groups/participants/create.json.liquid` | Adds people to a group the user is in (`conversation_id`, `participant_uuids`) |
| DELETE | `/api/chat/groups/participants` | `views/pages/api/groups/participants/delete.json.liquid` | Leaves a group (`conversation_id`) - only oneself |

**GET never writes.** `/inbox` neither creates a conversation nor marks one read: the session cookie is SameSite=Lax, so a cross-site link or redirect (or a prefetch) would otherwise do it on the user's behalf. Creation is a CSRF-checked POST, marking read goes over the WebSocket.

## Authorization

Access is gated by the `chat.inbox` permission (starting a group additionally by `chat.groups.create`) via `modules/user/helpers/can_do_or_unauthorized`. The WebSocket handlers check it too (`conversate` on subscribe and on every `receive`, `notifications` on subscribe), and the consumers that deliver a message to the other participants (`broadcast_new_message`, `send_push_notification`) skip anyone without it via `queries/participants/can_use_chat` - a subscription is only authorized when it's opened, so this is what stops delivery after a revocation. Consumers have no signed-in user, so that query adds the `authenticated` role itself, the way `modules/user/helpers/current_profile` does - a bare `can_do` on a profile loaded by id would deny everyone. Hosts grant it by overwriting `app/modules/user/public/lib/queries/role_permissions/permissions.liquid` (the example app grants it to `authenticated`). The branch name suggests room-level authorization work is in progress — channel handlers are the place participation is enforced.

## Who can find and message whom

- **Search** (`search.frame` and the example app's people list) goes through `queries/participants/search`: it matches the profile's `name` only, never the email (so it can't tell whether an address is registered), and only returns people who can use the chat. Those are found in the database by role: `queries/participants/chat_roles` lists the roles whose permissions include `chat.inbox` (plus `superadmin`), or returns null when `authenticated` grants it and nobody has to be filtered out.
- **Starting a conversation** (the first message, `POST /api/chat/conversations` -> `commands/conversations/find_or_create`) runs `find_or_create/check` before creating it: by default every other participant must be able to use the chat. That file is the place for a host's own rules on who may contact whom (overwrite it); the inbox runs it too, to show "This person can't receive messages" instead of the input. An existing conversation is opened regardless. There's no unique index, so `find_or_create` creates it under a lock: inside a `{% transaction %}` it first updates the single `conversation_lock` row (`commands/conversations/lock`), which holds a database row lock until commit, then looks for the conversation again and only then creates it - a second request at the same time (two tabs, a double click) waits and finds the first one's conversation. Only creating a conversation takes the lock. The row is made by a migration, and recreated outside the transaction when missing (a data import removes it).
- There is no blocking, opt-out or rate limit (decided 2026-10-26) - left to host apps.

## Group conversations

UI in progress. The sidebar's "New conversation" button (`/inbox?new=true`) shows the people picker (`partials/picker.liquid`, `module.picker` in pos-chat.js - it reuses `module.search.*` with its own state) in `.pos-chat-conversation-header`: the people picked look like a group's header (each one's avatar before their name; × on hover/focus takes one off), followed by a + button that opens a popover (common-styling's `pos-popover`) like a small sidebar - the search input on top, the people found below - opened on its own while nobody is picked and after each pick (`#pick`), closed by Escape or a click outside. There's no Start button: every pick (or person taken off) reloads `/inbox?new=true` with the people picked - one as `to_uuid` (the 1:1, as before), more as `to_uuids[]` - and `new=true` keeps the picker in the header. For several people the page shows the group of exactly them (`queries/groups/find_by_participants`; of several such groups the one with the newest message - decided 2026-12-02: the picker reuses a group of the same people, while `POST /api/chat/groups` itself still always creates a new one), or an empty draft (`data-to-uuids`) that `startConversation` creates with `POST /api/chat/groups` on the first message or attachment, like the 1:1 draft. Without `chat.groups.create` only one person can be picked (`data-max-selected`), and a group draft is shown as unavailable. Otherwise the inbox opens a group by `conversation_id` and sends to it; its header shows each person's avatar before their name (`.pos-chat-conversation-header-people`, shared with the picker) - on mobile the avatars (at most 4) are stacked before the names instead (`.pos-chat-conversation-header-avatars`), like the sidebar card; adding people and leaving have no UI yet. Decisions: no title, no admins (a group is told by its people); anyone in it can add people, who see the **whole history** (messages are filtered by `participant_ids array_contains` only); anyone can leave, nobody can remove others; a 1:1 can't be left and is never turned into a group (adding someone to a 1:1 = a new group, a UI concern). Participants stay in the `participant_ids` array (no membership table), capped by `queries/groups/max_participants` (`CHAT_GROUP_MAX_PARTICIPANTS`, default 50).

- `commands/groups/create` (`kind: group`, never deduplicated by participants), `groups/add_participants`, `groups/leave`. Their checks reuse `find_or_create/check` (the host's who-may-contact-whom rule) for the people being added.
- Every change of `participant_ids` (add and leave) takes the group's own row lock (`commands/groups/lock`: inside the `{% transaction %}`, it updates the conversation's `lock_token` to a new value - an update that changes nothing takes no lock) and re-reads the conversation under it: add writes the whole array (`set_participant_ids`), so without the lock a concurrent leave would be undone, and the cap would be exceeded. Not the global `conversation_lock` - that one is only for creating conversations, so changes of different groups don't wait for each other. Add writes `participant_read_ids` whole too, without the people added - a mark-read ping sent as someone left can leave them on it, and when they're added again the group has to be unread for them. Writing both arrays whole is safe only because they're read under the lock, which `mark_read` / `mark_unread` (row updates) wait for as well.
- `queries/conversations/find_member` is the light membership check (no profiles, no messages) - used by the `conversate` handlers, `POST /api/chat/uploads` and the group commands; `find_by_participant` adds the profiles (and the messages), for the inbox.
- The endpoints take profile uuids (`queries/participants/ids_by_uuids` validates and resolves them), the commands take ids.
- Events `chat_participants_added` / `chat_participant_left`; their consumers send `conversation_joined` / `conversation_left` with the unread counters to the affected person's notifications room (the client already updates the badge for any type carrying `unread_conversations`).
- Known gap: someone who leaves keeps receiving the group's `conversate` broadcasts on a subscription opened before leaving, until it reconnects (Action Cable can't drop one subscriber; `receive` re-checks, so they can't send). Fix when the UI lands: a per-group room key rotated on leave.

## Events

`messages/create/execute` publishes a `chat_message_created` event (`message_id`, `app_host`), validated by `lib/events/chat_message_created.liquid`. It has two consumers:

- `lib/consumers/chat_message_created/broadcast_new_message.liquid` — broadcasts immediately to every other participant's `notifications-<profile_id>` WebSocket room (real-time in-app notification). The payload (`type: "message_created"`) carries the sender's name and `sender_avatar_url`, the text, `preview` and `attachment_count` (`queries/messages/preview` makes the one-line summary - also used by the sidebar and the push notification), and the recipient's `unread_conversations` and `unread_at` (`queries/notifications/unread`); `mark_read` sends `type: "conversation_read"` with the same counters to the reader's own room when the read state changes. `assets/js/pos-chat-notifications.js` turns these into the `pos-chat:message` / `pos-chat:unread` DOM events for host apps and keeps `[data-pos-chat-unread-conversations]` elements showing the count (README, Live notifications); hosts start it with `{% render 'modules/chat/notifications/init' %}` (`views/partials/notifications/init.liquid`: checks `chat.inbox`, imports the consumer and the client by `asset_url`); it reads the starting count from `/api/chat/notifications.json` on start (the page doesn't count it, to keep page loads fast) and again on every connect; `unread_at` lets it ignore counts that arrive out of order. The example app shows the count on its Inbox link (`app/views/partials/header.liquid`), covered by `tests/notifications.spec.ts`.
- `lib/consumers/chat_message_created/notify_of_new_message.liquid` — debounces push notifications: waits about 10 seconds (`delay: 0.16` - the `background` tag's delay is in minutes), then checks whether the message is still the last one in its conversation. If it was superseded by a newer message, it's a no-op (the newer message's own delayed check will fire instead). Otherwise it publishes `message_notification_to_send` (`message_id`, `app_host`), validated by `lib/events/message_notification_to_send.liquid`.

`message_notification_to_send` has one consumer:

- `lib/consumers/message_notification_to_send/send_push_notification.liquid` — sends a Web Push notification (via `pos-module-push-notifications`, a required dependency) to every other participant who hasn't already read the message (checked against `conversation.participant_read_ids`). Because it only fires about 10 seconds after the last message in a burst, a rapid back-and-forth produces a single push, not one per message - and a recipient who reads the conversation within those seconds gets none.

## Testing

Playwright E2E only (no unit tests). `npm run pw-tests` runs the `test` project, which depends on a `setup` project (`auth.setup.ts`) and ignores `prepare-env.spec.ts` / `example.spec.ts`. Config notes:

- `testIdAttribute` is `data-tc` (not the Playwright default `data-testid`).
- `baseURL` comes from `MPKIT_URL`. Tests run against a live staging instance, not localhost.
- Page objects live in `tests/pages/`; test data in `tests/data/`.
- Seed data: `tests/data/seed/seed.sh` deploys fixtures + migrations in `tests/post_import/`. CI (`.github/workflows/e2e_tests_on_ps.yml`) reserves a CI instance, runs the seed, then the tests.

Run a single spec:

```bash
npx playwright test tests/messaging.spec.ts --project=test --reporter=list
```

## Linter scoping

`.platformos-check.yml` ignores dependency modules (`core`, `user`, `common-styling`) and silences `UnusedPartial` for channels, events, consumers, and lib queries (they're invoked dynamically by path, so the linter can't see the references).
