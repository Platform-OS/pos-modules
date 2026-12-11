# Change Log
All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](http://keepachangelog.com/)
and this project adheres to [Semantic Versioning](http://semver.org/).

## [0.1.0] - Unreleased

First version, extracted from an application.

### Added
- Notifications defined in files: triggers (typed `{% doc %}` params, fired by calling the trigger file), recipient resolvers, groups, default texts.
- Delivery in-app (inbox, live updates over websocket), by email and by push, with quiet hours and a daily digest.
- Per-user channel choices per group; required channels that cannot be switched off.
- Admin panel and JSON API: texts with preview and test send, rules per channel, change log, export and import, delivery log.
- Campaigns through SendGrid: own HTML or the shared layout, per-channel action URLs, audiences from fields, conditions on any table, groups, a described sentence (Anthropic or OpenAI) or an imported CSV list, scheduling, pause and cancel, duplicate, one-click unsubscribe, suppression list, open and click tracking with email results.
- Placeholders `recipient.first_name`, `recipient.full_name`, `recipient.email`, `link`.
