# Change Log
All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](http://keepachangelog.com/)
and this project adheres to [Semantic Versioning](http://semver.org/).

## [0.1.3] - Unreleased

### Changed
- The campaign tests skip the checks that call SendGrid when the constant `modules/notifications/SENDGRID_API_KEY` is not set, so they pass on CI without a SendGrid key.

## [0.1.2] - Unreleased

### Added
- Email attachments: a trigger lists `attachments: [<key>]`, files in `notifications/attachments/<key>.liquid` that return `{ "<file name>": { url } }` per recipient, and its emails sent at once carry those files (digest emails carry none). Trigger emails are sent with the module's own email template, `modules/notifications/notification`.

## [0.1.0] - Unreleased

First version, extracted from an application.

### Added
- Notifications defined in files: triggers (typed `{% doc %}` params, fired by calling the trigger file), recipient resolvers, groups, default texts.
- Delivery in-app (inbox, live updates over websocket), by email and by push, with quiet hours and a daily digest.
- Per-user channel choices per group; required channels that cannot be switched off.
- Admin panel and JSON API: texts with preview and test send, rules per channel, change log, export and import, delivery log.
- Campaigns through SendGrid: own HTML or the shared layout, per-channel action URLs, audiences from fields, conditions on any table, groups, a described sentence (Anthropic or OpenAI) or an imported CSV list, scheduling, pause and cancel, duplicate, one-click unsubscribe, suppression list, open and click tracking with email results.
- Placeholders `recipient.first_name`, `recipient.full_name`, `recipient.email`, `link`.
