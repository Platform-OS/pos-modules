# Changelog

All notable changes to this project will be documented in this file. Dates are displayed in UTC.

## v4.2.1

* Fix: a message's text is at most about 66 characters wide (`max-width: 66ch` on `.pos-chat-message-text`), so long messages are easier to read on wide screens. The bubble still shrinks to a shorter text; images and files keep their own widths.

## v4.2.0

* Feature: messages are formatted with Markdown - bold, italic, strikethrough, links (also the URLs and email addresses typed bare, opened in a new tab), quotes, bulleted and numbered lists, inline code and code blocks; a new line is still a line break. Headings, horizontal rules, tables, images and typed HTML are shown as typed, so HTML can be pasted as a code example. The messages sent before are shown formatted too, as they're stored as typed. The sidebar, the live notifications' `preview` and the push notifications show the text without its Markdown (the live notifications' `message` is still the text as typed). Rendered by the new `modules/chat/helpers/message_html` (and `message_markdown`, which escapes what isn't formatted), and styled by common-styling's `pos-prose`.

How to update from 4.1:

* Upgrade: an overwrite of `views/partials/message.liquid` keeps showing the text as plain text until it renders it with `{% function message_html = 'modules/chat/helpers/message_html', text: message.message %}{% print message_html %}`. An overwrite of `lib/queries/messages/preview.liquid` keeps the Markdown in the previews. A message's text is now paragraphs, lists and the like - if your CSS styles `.pos-chat-message-text`, check how they look.

## v4.1.0

* Feature: adding people to a conversation adds a system message to it - a line among the messages saying who added whom ("Anna Smith added Bob Jones", the new `modules/chat/system.participants_added` translation), sent live to everyone who has the conversation open. It isn't shown on the sidebar's card, sends no notifications, doesn't make the conversation unread and doesn't move it up the list. Messages have two new properties, `system` and `subject_ids`; the messages people write don't have them.

## v4.0.0

* Breaking: conversations between two people and group conversations are one kind of conversation - a conversation of more than two people is a group. The `kind` property is gone; every conversation is found by its people's `participants_key` (the new migration `20261215120000_set_conversations_participants_key` sets it on the existing conversations of two, in background jobs - until they finish, an older conversation of two isn't found by its people, so a duplicate could be started meanwhile).
* Breaking: `POST /api/chat/conversations` takes `participant_uuids` (one person, or more for a group - which needs `chat.groups.create`) instead of `to_uuid`, and returns the conversation of exactly these people when there is one (the one with the newest message), so starting the same group twice gives the same one. `POST /api/chat/groups` (and its `reuse`) is removed. Adding people and leaving moved to `POST` / `DELETE /api/chat/conversations/participants`. `/inbox?to_uuid=` still works; `/inbox?to_uuids[]=` opens the conversation of several people.
* Breaking: `commands/groups/*` and `queries/groups/*` are replaced by `commands/conversations/find_or_create`, `create` (always a new one), `add_participants`, `leave` and `lock_participants`, and `queries/conversations/find_by_key`, `find_by_participants` and `max_participants`. `queries/conversations/find_by_participants` takes `participant_id` (the current user) and `participant_ids`. `queries/records/find_by_uuid` is removed. Module files aren't deleted on deploy by default - add `chat` to `modules_that_allow_delete_on_deploy`, or the old `api/groups` pages stay and call commands that no longer exist.
* Feature: the + at the end of the header adds people to any started conversation. Added to a conversation of two, they make it a group - the same conversation, its whole history included - which needs `chat.groups.create` (without it the + isn't shown there). The two then have no conversation of their own any more: opening the chat with the other one starts a new, empty one.
* Change: only a conversation of three or more people can be left (checked again under its lock, so two people leaving a group of three at the same time don't both get out). A group left down to two is the conversation of those two again. Without `chat.groups.create`, starting or making a group fails with an error on the `group` field (the new `modules/chat/validation.groups_not_allowed` translation); `cannot_leave` and `without_participants` replace `not_a_group` and `group_without_participants`.

How to update from 3.x:

* Upgrade: before deploying, add `chat` to `modules_that_allow_delete_on_deploy` in `app/config.yml`, so the removed files (`views/pages/api/groups/*`, `lib/commands/groups/*`, `lib/queries/groups/*`, their GraphQL) are deleted. Otherwise they stay deployed and can still be called.
* Upgrade: check your overwrites in `app/modules/chat/public/`. An overwrite of `views/pages/inbox.liquid` or `views/partials/inbox.liquid` has to be redone from the new files - the inbox now renders `data-to-uuids` for every draft (`data-to-uuid` is gone, and `pos-chat.js` doesn't read it), and the header's + is rendered for any started conversation (`can_add_participants`). Overwrites of files under `groups/` have to move to their `conversations/` counterparts. Overwrites of the `not_a_group` / `group_without_participants` translations become `cannot_leave` / `without_participants`. An overwrite of `commands/conversations/find_or_create/check.liquid` keeps working - it gets `participant_ids` and `current_profile` as before.
* Upgrade: if your app calls the API itself, send `participant_uuids: [uuid]` instead of `to_uuid` to `POST /api/chat/conversations`, use it instead of `POST /api/chat/groups` (drop `reuse` - it's always reused now), and `/api/chat/conversations/participants` instead of `/api/chat/groups/participants`. From Liquid, use `modules/chat/commands/conversations/find_or_create` (or `create`), `add_participants` and `leave` instead of `modules/chat/commands/groups/*`, and `modules/chat/queries/conversations/max_participants` instead of `queries/groups/max_participants`. Links to `/inbox?to_uuid=` keep working.
* Upgrade: deploy at a quiet time. The migration schedules background jobs that set `participants_key` on the existing conversations of two (`pos-cli logs` shows `chat: set conversations participants_key` for each page of 100) - until they're done, such a conversation isn't found by its people, so starting a chat with someone could create a second, empty conversation with them. Browsers that still run the old `pos-chat.js` - a tab opened before the deploy, or a copy cached by a CDN when your asset URLs don't change on deploy - call the removed endpoints, so starting a conversation or adding people fails there until the page is reloaded with the new script (purge the CDN cache of `modules/chat/js/` if your stack keeps serving the old one). Conversations already started keep working.
* Upgrade: going back to 3.x isn't clean once conversations of two have been made groups - 3.x tells a group by `kind`, which they don't have, so it shows them as conversations between two people.

## v3.2.0

* Fix: the people found by the search (in the sidebar and the picker's + button) have their avatars, like in the conversations list and the header. `queries/participants/search` returns the people found as `queries/participants/profiles` does - from the user module's `modules/user/profiles/search` GraphQL, the one a host overwrites to add fields like an avatar - instead of from the chat's own search GraphQL, which only filters now.
* Feature: in a group conversation, each message shows its author's avatar - on the left of an incoming message, on the right of your own - as tall as a one-line bubble and level with the top of the first bubble. Like the date, it's shown once for messages sent one after another (within 7 minutes), and again whenever the author changes (`pos-chat-message-new-author`); a hidden one keeps its room, so the bubbles stay in line. Above the bubbles, aligned with them, the author's name is shown the same way - followed by the time when that's shown ("Jane Doe, 1 minute ago"), alone when only the author changed. `modules/chat/message` takes an optional `author` ({ name, image_src }), `modules/chat/messages` takes `group` and `participants` (the authors not among them are looked up in one query); a conversation between two people is rendered as before.
* Change: a message's time is shown relative to now, like the sidebar's - "now", "5 minutes ago", up to "2 days ago", then the full date - with the full date on hover (common-styling's `time` with `format: 'relative'`, refreshed every 30 seconds).
* Change: the "New conversation" picker stacks the avatars of the people picked before their names (at most 7, at full size), like a group's header, on every screen - each person no longer has an avatar of their own next to their name.
* Fix: the "New conversation" picker separates the names of the people picked with commas on every screen, like a started group's header - on wide screens they had none.
* Change: in the "New conversation" picker, the hover background of a person picked is as tall as a button (`--pos-height-button`), and their name has a little room on each side.

## v3.1.0

* Feature: group conversations. `POST /api/chat/groups` starts one (`participant_uuids`), `POST /api/chat/groups/participants` adds people to one (anyone in it can, they see its whole history), `DELETE /api/chat/groups/participants` leaves one. Starting one requires the new `chat.groups.create` permission, so nothing changes until you grant it. A group has no name or admins, at most 50 people (the `CHAT_GROUP_MAX_PARTICIPANTS` constant), and its people have to pass `commands/conversations/find_or_create/check` like anyone a conversation is started with. See the README, Group conversations.
* Feature: group conversations in the inbox. The sidebar's "New conversation" button (`/inbox?new=true`) opens a people picker in the conversation's header: one person opens the conversation between the two of you, more open the group of exactly them (or an empty one, started with its first message). Without `chat.groups.create` only one person can be picked. A group's sidebar card and header show its people's names and stacked avatars, and the header's + button adds people to it. New partials `modules/chat/picker` and `modules/chat/picker_add`; `search.frame?mode=pick` returns the people found as buttons for the picker. Requires common-styling 1.43.0 or newer.
* Feature: the `chat_participants_added` and `chat_participant_left` events, and the `conversation_joined` / `conversation_left` live notifications carrying the new unread counters.
* Change: a conversation has a `kind` property - `group` for a group, not set for a conversation between two people (the existing ones need no migration). `queries/conversations/find_by_participants` and starting a conversation by `to_uuid` only find conversations without it, so a group with the same two people is never taken for their conversation.
* Performance: the participants' profiles of a conversation are looked up in one query (the new `queries/participants/profiles`) instead of one `profiles/find` each - in `queries/conversations/find_by_participant`, `find_by_participants`, `commands/conversations/find_or_create/check` and the `broadcast_new_message` and `send_push_notification` consumers. A host that overrode the `queries/profiles/find` Liquid query no longer changes these profiles - an override of the `modules/user/profiles/search` GraphQL still does, as in the conversations list since v2.10.1.
* Performance: sending a message, marking a conversation read, opening its live view and attaching a file only check that the user takes part in the conversation (the new `queries/conversations/find_member`), without loading the participants' profiles each time.
* Change: a group stores its people's sorted ids as `participants_key` (`helpers/participants_key`), kept up to date by `commands/groups/create`, `add_participants` and `leave`, so `queries/groups/find_by_participants` finds the group of exactly some people with one exact match, however many groups they share.
* Feature: `POST /api/chat/groups` takes `reuse: true`, to get the group of exactly these people when there is one instead of a new one (`commands/groups/find_or_create`, under the same lock as starting a conversation between two people, so requests at the same time start just one). The inbox's group draft sends it, so two people starting the same group, two tabs, or a start sent again after a timeout no longer make duplicate groups.
* Change: a person is named the same way everywhere - in the inbox, in the `sender_name` of the `message_created` live notification (and the `pos-chat:message` event) and in the push notification: their first and last name, or the profile's `name` when neither is set (the new `helpers/profile_name`, overwrite it to change it). Before, the people search and the notifications showed the profile's `name` first, and a conversation's header the first name followed by an empty last name.
* Performance: the conversations list loads only the profiles its cards show - the current user and the first 8 others of each conversation - instead of every participant of every group on the page (up to 2500 for 50 groups of 50), and picks them out by id in one step. A group's card names them followed by "+N" for the rest (the new `modules/chat/participants_more` translation); its `participants` no longer hold everyone - use `participant_ids` for that.
* Accessibility: the people picker's search is a combobox - the focus stays in the input while the arrows move through the people found (announced by screen readers), and Enter picks one.
* Change: requests time out with `AbortSignal.timeout` joined with the caller's signal by `AbortSignal.any` (in `pos-chat.js` and `pos-chat-notifications.js`), so nothing is left listening once a request is done. Needs Chrome 116, Safari 17.4 or Firefox 124 - no higher than the Popover API the picker already uses.
* Change: the conversations list's GraphQL returns the last message's `autor_id`, and the conversation's `kind`.

## v3.0.0

* Breaking: messages are rendered only on the server, by `modules/chat/message`, so a message looks the same however it reaches the page. The inbox no longer builds messages in the browser from data:
  * Older messages (scrolling to the top of a conversation) are loaded as HTML from `GET /messages.frame` (`conversation_id`, `before`, `per_page`), rendered the same way as the inbox renders the conversation (the new `modules/chat/messages` partial, also used by the inbox).
  * A new message is broadcast to the conversation's `conversate` room as `{ html, preview }` - the message rendered by `modules/chat/message` and the sidebar card's text. The raw `message`, `autor_id`, `sender_name`, `created_at` and `media` fields are gone; the `<li>` carries `data-id` and `data-autor-id`, and its `<time datetime>` the time. The same HTML goes to both participants, so the inbox adds `pos-chat-message-authored` itself. For data about new messages, use the `notifications-<profile_id>` channel and the `pos-chat:message` event, which are unchanged.
  * The `pos-chat-template-message-sent` / `pos-chat-template-message-received` templates, the `as_template` parameter of `modules/chat/message`, and `buildMessageElement` / `formatFileSize` in `pos-chat.js` are removed. An overwrite of `modules/chat/message` now changes live and older messages too.
* Removed: `GET /api/chat/messages.json` and `GET /api/chat/conversations` (and the `modules/chat/json/*` partials) - the inbox doesn't use them any more. `POST /api/chat/conversations` stays.
* Fix: messages shown live carry their `data-id`, like the ones the inbox renders.

## v2.11.1

* Fix: the inbox's requests to the server give up after 30 seconds (`requestTimeout` in the inbox's settings). Each kind runs one at a time, so a request that never got an answer (a dropped connection, a stalled proxy) kept older messages from loading, the sidebar from updating, or the Send button disabled until the page was reloaded. Older messages that time out show the usual error toast and can be tried again by scrolling up. A first message that times out stays in the input, the same as when starting the conversation fails.
* Change: a people search still running is aborted when a newer one starts or the search is cleared, and the live notifications abort a read of the unread count when a newer one starts (on start the count is read once, and again when the socket connects). The newer one's results are the only ones used, as before, but the browser and the server no longer finish the older request.

## v2.11.0

* Change: a new message in the conversation open in the inbox (from either side) no longer reloads the whole sidebar. Its card is updated in place - the text, the time, and its place at the top of the read conversations - and the list is only reloaded for messages in the other conversations. When the server has to say where the card goes (the tab is hidden, so the conversation is unread now; the card isn't loaded yet or is still a draft), the list is reloaded as before.
* Feature: the messages broadcast to a conversation's `conversate` room carry `preview` - the card's one-line text (see `queries/messages/preview`).

## v2.10.2

* Fix: the inbox's texts (`window.pos.translations.chat`) and the CSRF token are printed into the page's scripts as JSON strings. A translation with a line break stopped the inbox script from running, a backslash changed the text, and quotes or `<` / `>` / `&` came out as HTML entities (`&#39;`) where the text isn't shown as HTML. A `</script>` in a translation can't end the script either.

## v2.10.1

* Performance: the conversations list (the inbox sidebar, its live reloads and `GET /api/chat/conversations`) looks up the participants' profiles for the whole page in one query (the user module's `modules/user/profiles/search` GraphQL, with the same slugs as `profiles/find`), instead of one `profiles/find` per participant of each conversation (up to 100 for a page of 50). The attachment types for "Sent an image" previews are looked up the same way. A host that overrode the `queries/profiles/find` or `queries/profiles/search` Liquid query no longer changes the profiles in the list - an override of the `modules/user/profiles/search` GraphQL (like one adding an avatar) still does.

## v2.10.0

* Removed: the unused `modules/chat/queries/conversations/find` and `modules/chat/queries/conversations/search` queries (and `graphql/conversations/search_by_message`), and the unused `pos-chat-csrfToken.js`. Use `queries/conversations/find_by_participant` and `queries/conversations/search_by_participant` instead.
* Fix: the inbox no longer fails to start when the host app has its own `window.pos` without `window.pos.modules` (or `translations`) - each part is created when missing.
* Fix: `theme/simple/message_button` shows "Message" when given neither `label` nor `label_key` (it showed nothing).
* Fix: the uploader's 10 MB limit is set explicitly, the same as the upload property's `content_length` - it was read from an attribute nothing rendered and only matched because 10 MB is the uploader's default.
* Change: a message sent to a conversation the user isn't part of is logged as `not a participant, message dropped` (the log said it would be stored on the sender's side, which it never was), and both logs in `conversate/receive` use `type:`. The leftover commented-out e-mail notification there is removed.
* Docs: the push notification is debounced by about 10 seconds (`delay: 0.16` minutes), not 1 or 10 minutes as CLAUDE.md said; `schema/uploads.yml` explains that `metadata` holds JSON in a string property.

## v2.9.1

* Fix: a message with attachments only, sent without a `message` (or with `null`), is stored. The `create` mutation required the text, so such a message was lost with a GraphQL error - the inbox always sends a text (empty for attachments only), so only other clients were affected.
* Fix: the push notification's title is translatable (`modules/chat/push_title`, "New message from %{name}"). It's in the instance's default language, as it's sent from a background job.
* Fix: the debounced push notification check skips a message that no longer exists, instead of searching every conversation's messages for it.

## v2.9.0

* Feature: the `message_created` live notification and the `pos-chat:message` event detail carry `sender_avatar_url` (the sender's picture as the inbox shows it, `null` when the host's profiles have no avatar), `preview` (the text on one line, cut to 150 characters, or "Sent an image" / "Sent an attachment" for a message with files only - ready for a toast) and `attachment_count`.
* Change: the inbox sidebar and the push notification make their one-line summary of a message with the new `queries/messages/preview` (the same as the notification's `preview`). Line breaks in the sidebar's last-message preview and in the push notification's text are shown as spaces, and the push notification's text ends with "…" instead of "..." when cut.

## v2.8.3

* Fix: in the inbox sidebar, a long last-message preview no longer runs into the date next to it. The date is always shown in full on one line ("23 minutes ago" wrapped on narrow screens), the preview takes the rest of the row and is cut with an ellipsis, and the two keep a gap between them (it used a CSS variable that doesn't exist, so there was none).

## v2.8.2

* Performance: `modules/chat/notifications/init` no longer counts the unread conversations while the page is rendered, so it adds no database query to every page of the host app. The notifications client reads the number from `GET /api/chat/notifications.json` as soon as it starts, after the page has loaded, and fills the `[data-pos-chat-unread-conversations]` badges then.

## v2.8.1

* Fix: in the inbox sidebar, the highlight behind the open conversation no longer sticks out past the sidebar's border for a moment after the page loads. It took the card's new size with a transition when the card got narrower (the date in it is shortened after load), and now takes it at once - only its move between conversations on hover is animated.

## v2.8.0

* Feature: the inbox sidebar is kept up to date without reloading the page. A new message in any conversation (or one the user sends) moves it to the top with its new last message, a new conversation shows up, and a conversation read in another tab or on another device is no longer shown as unread. The inbox starts the live notifications itself for this, so it works without `modules/chat/notifications/init` in the layout too.
* Fix: a message in the conversation open in the inbox no longer makes the number of unread conversations go up and back down a moment later (the badge flashed). The number counted with it is held back while the inbox marks the conversation read, and is shown after 5 seconds only if that doesn't happen.
* Change: with the app open in several tabs, `pos-chat:message` is fired in only one of them (the one with the conversation open, otherwise the focused or visible one), so a toast or a sound isn't repeated in each tab. The tabs agree over a `BroadcastChannel`, which delays the event by about 0.2 s. `pos-chat:unread` and the badges are still updated in every tab. Code that has to run in every tab can use the new `window.pos.modules.chat.notifications.onMessage(callback)`.
* Change: `conversations.frame` takes an optional `conversation_id`, shown as the open conversation, and each item of the list carries the conversation's id as `data-conversation-id`.

## v2.7.0

* Feature: live notifications for any page of the host app, not only the inbox. `{% render 'modules/chat/notifications/init' %}` in the layout starts them for users who can use the chat: the page gets a `pos-chat:message` event on `document` for each new message (sender, text, conversation and its inbox url, and `active` when the inbox on that page has it open), a `pos-chat:unread` event when the number of unread conversations changes, and every element with the `data-pos-chat-unread-conversations` attribute shows that number (hidden at 0). The current number is also `window.pos.modules.chat.notifications.unread_conversations`. See the README, Live notifications. The example app shows it as a badge on the Inbox link.
* Feature: the notifications sent to the `notifications-<profile id>` room carry a `type` (`message_created`), the recipient's `unread_conversations` and `unread_at` (when it was counted, so a client can ignore an older count arriving late). Reading a conversation sends a `conversation_read` notification with the new number to the reader's own room, so the number goes down in their other tabs and devices too.
* Feature: `GET /api/chat/notifications.json` returns the current user's `unread_conversations` and `unread_at`. The notifications client reads it every time it connects, as the WebSocket doesn't replay what was sent while it wasn't connected.
* Change: an unread conversation in the inbox sidebar is shown with a ring around the avatar instead of a dot on the right.
* Fix: a conversation without a message yet (started by attaching a file that was never sent) is no longer counted as unread by `queries/conversations/number_of_unread_by_participant` - it isn't listed, so it couldn't be opened and read either.
* Change: `commands/messages/create` takes the optional `conversation` and `current_profile` and then marks the conversation unread for the others before publishing `chat_message_created`, so the event's consumers see it unread. The `conversate` channel passes them.
* Upgrade: if your app overwrites `views/partials/channels/conversate/receive.liquid`, pass `conversation: conversation, current_profile: current_profile` to `modules/chat/commands/messages/create` and remove the `mark_unread` call after it - otherwise the number of unread conversations sent with a new message can be one too low until the next change.

## v2.6.0

* Feature: a conversation opened with `to_uuid` that isn't started yet (it is created with its first message), or has no message yet, is shown on top of the sidebar's conversations list, highlighted as the open one, instead of not being in the list at all.

## v2.5.0

* Feature: the inbox sets the page title through `content_for 'meta_title'`, with the other person's name when a conversation is open ("Jane Doe - Inbox") and the new `modules/chat/inbox_title` translation otherwise. Layouts that read the slot, like the community module's, show it; others ignore it. The slot holds plain text, so a layout must escape it when printing it.

## v2.4.0

* Security: `GET /api/chat/conversations` no longer returns the participants' whole profiles (email, `user_id`, roles, 2FA and email verification status) - only their `id`, `uuid`, `name`, `first_name` and `last_name`. Before, anyone who could use the chat could read the email address of everyone they had a conversation with.
* Fix: a conversation with many images opens scrolled to the newest message again. Images now take their space before they load (from the dimensions stored with the upload), and an image loading while the user is at the bottom keeps the newest message in view, instead of a smooth scroll that stopped short as more images came in.
* Fix: files with the same name sent from one page view (like two photos named `image.jpg`) no longer replace each other - the second one replaced the first one's file, so both messages showed it. Every file now gets its own presigned upload from the new `GET /api/chat/uploads/presign` (`presign_url` of common-styling's uploader), which requires common-styling 1.41.0.
* Upgrade: requires common-styling 1.41.0 or later (the uploader's `presign_url`) - update it together with the chat.

## v2.3.0

* Security: `GET /inbox` no longer creates conversations or marks them read, so a link or redirect from another site (or a prefetch) can't do it on the user's behalf. A new conversation is created by `POST /api/chat/conversations` (CSRF-protected) when its first message or attachment is sent, and the open conversation is marked read over the WebSocket.
* Security: `per_page` of the message history and conversation list (`/api/chat/messages`, `/api/chat/conversations`, `/conversations.frame`) is capped at 50, so a single request can't load an unbounded number of records.
* Security: users without the `chat.inbox` permission no longer get new messages through the `notifications` channel or as push notifications - revoking it now stops the delivery of messages, including on a channel subscribed to before.
* Security: the people search matches names only, not email addresses, so it can no longer be used to find out whether an email address is registered or whose it is.
* Change: the people search only lists people who can use the chat (their roles grant `chat.inbox`), and a conversation can only be started with such a person - the inbox shows "This person can't receive messages" otherwise. Hosts can add their own rules on who may contact whom by overwriting `commands/conversations/find_or_create/check.liquid`.
* Security: the 10 MB attachment limit is now enforced on the upload itself (S3 refuses larger files), not only against the size the browser reports - before, files up to 100 MB could be stored.
* Security: the inbox page no longer puts the whole profile of the signed-in user (email, roles, 2FA status...) into `window.pos.profile` - only its `id`, the one field the chat uses. `window.pos.profile.timezone` is no longer set either, and the client no longer sends its own id and name with each message (the server never used them).
* Change: `/inbox?to_uuid=<profile uuid>` opens an empty chat until the first message is sent, so the conversation no longer exists right after the link is opened. Links to it keep working unchanged.

## v1.0.9

* Fix: fix dependencies version

