# Push Notifications Module

This module adds [Web Push](https://developer.mozilla.org/en-US/docs/Web/API/Push_API) notifications to your platformOS application: users subscribe a browser with one button, and your code sends them notifications that show up even when the site isn't open. It talks to the browsers' push services directly, with no third-party service in between. It implements the [Web Push protocol (RFC 8030)](https://www.rfc-editor.org/rfc/rfc8030) with [VAPID authentication (RFC 8292)](https://www.rfc-editor.org/rfc/rfc8292) and [payload encryption (RFC 8291](https://www.rfc-editor.org/rfc/rfc8291) / [RFC 8188)](https://www.rfc-editor.org/rfc/rfc8188), entirely in Liquid.

This module follows the [platformOS DevKit best practices](https://documentation.platformos.com/developer-guide/modules/platformos-modules) and includes the [core module](https://github.com/Platform-OS/pos-modules/tree/master/pos-module-core) as a dependency, enabling you to implement patterns such as [Commands](https://github.com/Platform-OS/pos-modules/blob/master/pos-module-core/README.md#commands--business-logic) and [Events](https://github.com/Platform-OS/pos-modules/blob/master/pos-module-core/README.md#events). It also depends on the [user module](https://github.com/Platform-OS/pos-modules/tree/master/pos-module-user) (subscriptions belong to users) and the [common-styling module](https://github.com/Platform-OS/pos-modules/tree/master/pos-module-common-styling) (the button and the subscriptions list use its styles).

Encryption (ECDH → HKDF → AES-128-GCM) has been verified byte-for-byte against a reference implementation and by real delivery in Chrome and Firefox.

## Installation

The platformOS Push Notifications Module is available on the [Partner Portal Modules Marketplace](https://partners.platformos.com/marketplace).

### Prerequisites

Before installing the module, ensure that you have [pos-cli](https://github.com/Platform-OS/pos-cli#overview) installed. This tool is essential for managing and deploying platformOS projects. Generating the keys also needs `openssl` and `npx` (Node.js).

The module is fully compatible with [platformOS Check](https://github.com/Platform-OS/platformos-lsp#platformos-check----a-linter-for-platformos), a linter and language server that supports any IDE with Language Server Protocol (LSP) integration. For Visual Studio Code users, you can enhance your development experience by installing the [VSCode platformOS Check Extension](https://marketplace.visualstudio.com/items?itemName=platformOS.platformos-check-vscode).

### Installation Steps

1. **Navigate to your project directory** where you want to install the module.

2. **Run the installation command**:

```bash
pos-cli modules install push_notifications
```

This command installs the module along with its dependencies (`core`, `user` and `common-styling`) and adds it to the `pos-module.json` file in your project directory, which tracks the modules your project uses.

## Setup

If you haven't done it already, follow the instructions to set up the [user module](https://github.com/Platform-OS/pos-modules/blob/master/pos-module-user/README.md#setup) - a user has to be signed in to subscribe.

### Quick start with the `install` generator

The fastest way to wire things up is the bundled generator. It asks whether to add the `init` partial to your layout(s) (or creates `app/views/layouts/application.liquid` when you have none), and whether to generate the keys and store them as constants on an environment ([step 1](#1-generate-the-keys-and-store-them-as-constants)) - and does it for you if you say yes:

```bash
pos-cli generate run modules/push_notifications/generators/install
```

Run it again, answering "no" to the layouts, for every other environment you need the keys on. You still have to do [step 3](#3-add-the-subscribe-button-and-the-subscriptions-list) and [step 4](#4-serve-the-service-worker-from-the-root-of-your-domain) yourself.

The manual steps are below.

### 1. Generate the keys and store them as constants

The module needs five [constants](https://documentation.platformos.com/developer-guide/variables/context-variable#constants), on **every** environment (local and staging included) - no migration sets them for you. Sending fails with a `configuration` error while any of them is missing.

| Constant | What it is |
|---|---|
| `modules/push_notifications/VAPID_PUBLIC_KEY` | Identifies your application to the push services, the browser subscribes with it |
| `modules/push_notifications/VAPID_PRIVATE_KEY` | Signs every request sent to a push service |
| `modules/push_notifications/VAPID_SUBJECT` | Your contact details for the push services, `mailto:` or `https:` |
| `modules/push_notifications/PUSH_SENDER_PRIVATE_KEY_PEM` | Encrypts the notifications (PEM) |
| `modules/push_notifications/PUSH_SENDER_PUBLIC_KEY` | Its public key, base64url |

Replace `<env>` with the name of your environment:

```bash
VAPID_KEYS=$(npx web-push generate-vapid-keys)
VAPID_PUBLIC=$(echo "$VAPID_KEYS" | grep -A1 "Public Key:" | tail -1)
VAPID_PRIVATE=$(echo "$VAPID_KEYS" | grep -A1 "Private Key:" | tail -1)

pos-cli constants set <env> --name "modules/push_notifications/VAPID_PUBLIC_KEY" --value "$VAPID_PUBLIC"
pos-cli constants set <env> --name "modules/push_notifications/VAPID_PRIVATE_KEY" --value "$VAPID_PRIVATE"
pos-cli constants set <env> --name "modules/push_notifications/VAPID_SUBJECT" --value "mailto:admin@yoursite.com"

openssl ecparam -name prime256v1 -genkey -noout -out sender_private.pem
pos-cli constants set <env> --name "modules/push_notifications/PUSH_SENDER_PRIVATE_KEY_PEM" --value "$(cat sender_private.pem)"

PUSH_SENDER_PUBLIC=$(openssl ec -in sender_private.pem -pubout -conv_form uncompressed -outform DER | tail -c 65 | base64 | tr -d '\n' | tr '+/' '-_' | tr -d '=')
pos-cli constants set <env> --name "modules/push_notifications/PUSH_SENDER_PUBLIC_KEY" --value "$PUSH_SENDER_PUBLIC"

rm sender_private.pem
```

Keep the private keys secret, like any other credential. Don't change the VAPID keys once users have subscribed: their existing subscriptions were made with the old public key, and the push services refuse notifications signed with a different one - they would have to subscribe again.

> **Known limitation:** RFC 8291 recommends a new sender key for every message, so that a leaked key can't decrypt the messages sent before. Liquid can't generate keys, so every message is encrypted with the same sender key (`PUSH_SENDER_PRIVATE_KEY_PEM`). The notifications are encrypted and delivered correctly, but if this key leaked, every notification sent with it could be decrypted by whoever recorded them. Treat it as carefully as the VAPID private key.

### 2. Add the `init` partial to your layout

Render it in the `<head>` of your layout, after [common-styling's `init`](https://github.com/Platform-OS/pos-modules/blob/master/pos-module-common-styling/README.md) (the module's scripts use it, and it provides the CSRF token the subscribe requests are sent with):

```liquid
<head>
  ...
  {% render 'modules/common-styling/init' %}
  {% render 'modules/push_notifications/init' %}
</head>
```

It adds the module's CSS and a small script. The JavaScript itself (`pos-push.js`) is only loaded on the pages that show the subscribe button or the subscriptions list, so the other pages don't pay for it.

The `init` partial takes these optional parameters:

| Parameter | Default | Description |
|---|---|---|
| `service_worker_path` | `/sw.js` | Where the service worker is served from, see [step 4](#4-serve-the-service-worker-from-the-root-of-your-domain) |
| `subscribe_url` | `/push_notifications/subscriptions` | Lists (`GET`) and creates (`POST`) the current user's subscriptions |
| `destroy_url` | `/push_notifications/subscriptions/destroy` | Deletes a subscription |
| `rotate_url` | `/push_notifications/subscriptions/rotate` | Called by the service worker when the browser replaces a subscription, see [Expiry and rotation](#expiry-and-rotation) |
| `vapid_public_key` | the `VAPID_PUBLIC_KEY` constant | The VAPID public key the browser subscribes with |

### 3. Add the subscribe button and the subscriptions list

The module doesn't ship a page for this, so you can put it where it fits your application, for example on a settings page. There are two partials:

```liquid
{% liquid
  function subscriptions = 'modules/push_notifications/queries/subscriptions/search',
    user_id: context.current_user.id,
    active: true,
    limit: 100,
    page: 1
%}

{% render 'modules/push_notifications/toggle' %}
{% render 'modules/push_notifications/subscriptions/index', subscriptions: subscriptions.results %}
```

- **`toggle`** is a "Turn notifications on" / "Turn notifications off" button. It finds out by itself whether *this browser* is subscribed: it compares the browser's own push subscription with the user's subscriptions on the server. (The notification permission alone can't tell, as it stays granted after the subscription is deleted.) When the browser can't use push at all, the button stays hidden. On iOS, and in Safari versions that only allow push for apps added to the Dock, it shows instructions to install the site as an app instead.
- **`subscriptions/index`** lists the user's subscriptions (browser, date, a delete button) and marks the one of the browser the page is viewed in with "This browser". The endpoints of the subscriptions are never shown.

Both use common-styling's classes (`pos-button`, `pos-table`, `pos-tag`), so they need no styling of your own. See `app/views/pages/settings.liquid` in the [example application](#example-application).

### 4. Serve the service worker from the root of your domain

Notifications are shown by a [service worker](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API). A service worker only controls the pages under the path it's served from, so it has to be served from the root of your domain. platformOS serves `sw.js`, `sw-<number>.js` (for example `sw-2.js`) and `serviceworker.js` at the root when they're placed directly in your `app/assets/` directory, not in a subfolder. Other names are not served at the root. Copy the module's service worker there:

```bash
cp modules/push_notifications/public/assets/sw.js app/assets/sw.js
```

It's then served at `/sw.js`, the default `service_worker_path`. If you name it differently, pass the path to `init` - as a plain path, not with `asset_url`/`asset_path`, which return its `/assets/...` address:

```liquid
{% render 'modules/push_notifications/init', service_worker_path: '/sw-2.js' %}
```

If your application already has a service worker, add the `push`, `notificationclick` and `pushsubscriptionchange` listeners from the module's `sw.js` to it instead - a page can only have one.

Copy the file again when you update the module, to get its changes.

### Managing Module Files

The default behavior of modules is that **the files are never deleted**. It is assumed that developers might not have access to all of the files, and thanks to this feature, they can still overwrite some of the module's files without breaking them. Since this module is fully public, it is recommended to delete files on deployment. To do this, ensure your `app/config.yml` includes the module and its dependencies in the list `modules_that_allow_delete_on_deploy`:

```yaml
modules_that_allow_delete_on_deploy:
  - core
  - common-styling
  - user
  - push_notifications
```

## Sending notifications

### To users

Use `broadcast` to send a notification to every browser the given users subscribed:

```liquid
{% liquid
  assign payload = { "title": "New message", "body": "Anna sent you a message", "url": "/inbox" }
  function result = 'modules/push_notifications/commands/notifications/broadcast',
    user_ids: [recipient.id],
    payload: payload,
    ttl: null,
    urgency: null
%}
```

It returns `{ "queued": 2 }` - the number of subscriptions the notification was queued for. Each one is sent by `send` (below) in a background job, so the result doesn't tell whether they were delivered: listen to the [events](#events) for that. You can pass any number of users.

### To one subscription

`send` sends it right away, to one subscription, and returns the result:

```liquid
{% liquid
  function result = 'modules/push_notifications/commands/notifications/send',
    subscription_id: subscription.id,
    payload: payload,
    ttl: 3600,
    urgency: 'high'
%}
```

`result.valid` is `true` when the push service accepted the notification, otherwise `result.errors` and `result.status_code` (the push service's response, `0` when it couldn't be reached) say why. If you have already loaded the subscription, pass it as `subscription` too, to save a query.

### Parameters

| Parameter | Description |
|---|---|
| `payload` | The notification: `title`, `body`, `url` (opened when the notification is clicked, `/` by default), `icon`, `badge` (URLs of images), `tag` (a notification replaces the one shown with the same tag; `push-notification` by default, so a new one replaces the previous one) |
| `ttl` | How long, in seconds, the push service keeps the notification while the browser is offline. `86400` (a day) by default |
| `urgency` | `very-low`, `low`, `normal` (default) or `high` - a hint to the push service, which may delay less urgent notifications to save battery |

The payload is encrypted, so only the browser can read it. Push services limit its size to about 4 KB - keep it short, and link to the content with `url`.

### Testing on staging and development

On `staging` and `development` environments, the module adds a page at `/_push_notifications` where a signed-in user can send a notification to their own subscriptions. It's not available on other environments.

## Events

The module publishes these [events](https://github.com/Platform-OS/pos-modules/blob/master/pos-module-core/README.md#events). Add a consumer to react to them, for example `app/lib/consumers/push_notification_failed/log_failure.liquid`:

| Event | When | Payload |
|---|---|---|
| `push_subscription_created` | A user subscribed a browser | `subscription_id`, `user_id`, `endpoint`, `browser` |
| `push_subscription_deleted` | A subscription was deleted - by the user, or because it expired | `subscription_id`, `user_id` |
| `push_subscription_expired` | The push service answered that the subscription no longer exists (`404`/`410`), so it was deleted | `subscription_id`, `user_id` |
| `push_subscription_rotated` | The browser replaced a subscription and the stored one was updated | `subscription_id`, `user_id`, `endpoint`, `browser` |
| `push_notification_sent` | The push service accepted a notification | `subscription_id`, `user_id` |
| `push_notification_failed` | The push service refused a notification | `subscription_id`, `user_id`, `status_code` |

A notification refused because of the push service's rate limit (`429`), or that couldn't reach the push service at all, publishes no event: only `send`'s result has the error. Notifications are not sent again automatically.

## Subscriptions

A subscription is stored for each user and browser (the `modules/push_notifications/subscription` table): the push service's `endpoint`, the browser's keys (`p256dh`, `auth`), the `browser` (guessed from the push service: Chrome, Firefox, Safari, Edge or Unknown) and `user_id`.

| Command / query | Description |
|---|---|
| `modules/push_notifications/commands/subscriptions/create` | `user_id`, `endpoint`, `p256dh`, `auth`. If the user already has a subscription with the same endpoint, it's returned instead of creating another one. Two users signed in in the same browser in turn each get their own subscription, and both get their notifications in it |
| `modules/push_notifications/commands/subscriptions/delete` | `id` or `endpoint` |
| `modules/push_notifications/queries/subscriptions/search` | `user_id` or `user_ids`, `active`, `limit` (20 by default), `page`. Returns `results`, `total_entries` and `total_pages` |
| `modules/push_notifications/queries/subscriptions/find` | `id`, or `endpoint` with an optional `user_id` |

To delete a user's subscriptions, for example when their account is deleted, search for them and `delete` each one.

### Allowed push services

The server sends the notifications to the subscription's endpoint, so to prevent it from sending requests to any address a user stores, only the endpoints of the known push services are accepted (`https`, with no port): `fcm.googleapis.com` and `android.googleapis.com` (Chrome, Edge on Android and other Chromium browsers), `*.push.services.mozilla.com` (Firefox), `*.push.apple.com` (Safari) and `*.notify.windows.com` (Edge on Windows). Any other endpoint is refused when subscribing, and no notification is sent to it. To allow another push service, overwrite `modules/push_notifications/public/lib/helpers/endpoint_allowed.liquid` (it gets the `endpoint` and returns `true` or `false`). Your copy replaces the whole list, so start from the module's file and add your host to it.

### Expiry and rotation

Subscriptions that no longer work are removed in two ways:

- When a push service answers that a subscription doesn't exist any more (`404`/`410`), it's deleted and `push_subscription_expired` is published.
- When the browser replaces a subscription by itself (the [`pushsubscriptionchange`](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/pushsubscriptionchange_event) event, even without the site being open), the service worker sends the new one to `POST /push_notifications/subscriptions/rotate`, which updates the stored subscription and publishes `push_subscription_rotated`. As no page may be open to provide a CSRF token, this request is authorized by the old subscription's endpoint and keys instead, which only that browser knows.

## Endpoints

The table below outlines the [resourceful routes](https://documentation.platformos.com/developer-guide/modules/platformos-modules#resourceful-route-naming-convention) provided by the module, used by its JavaScript:

| HTTP method | slug | page file path | description |
|---|---|---|---|
| GET | `/push_notifications/subscriptions` | `modules/push_notifications/public/views/pages/push_notifications/subscriptions/index.liquid` | The current user's subscriptions as JSON (`[{ "id", "endpoint" }]`) |
| POST | `/push_notifications/subscriptions` | `modules/push_notifications/public/views/pages/push_notifications/subscriptions/create.liquid` | Stores a subscription for the current user (`subscription[endpoint]`, `subscription[keys][p256dh]`, `subscription[keys][auth]`). Returns `{ "ok": true, "id" }`, or `422` with `errors` |
| POST | `/push_notifications/subscriptions/destroy` | `modules/push_notifications/public/views/pages/push_notifications/subscriptions/destroy.liquid` | Deletes one of the current user's subscriptions (`id`) and redirects to `return_to` |
| POST | `/push_notifications/subscriptions/rotate` | `modules/push_notifications/public/views/pages/push_notifications/subscriptions/rotate.liquid` | Replaces a subscription, called by the service worker |
| GET, POST | `/_push_notifications` | `modules/push_notifications/public/views/pages/_push_notifications/` | Test page, `staging` and `development` only |

## JavaScript

Your own scripts can use the module once it's loaded. As they may run before `pos-push.js` is loaded, wait for the `pos.modules.push.ready` promise, which the `init` partial creates right away:

```js
const push = await pos.modules.push.ready;

if(push && !push.settings.error){
  push.settings.subscription.id;         // the id of this browser's subscription, or null
  push.settings.requiresInstallForPush;  // the browser needs the site installed as an app to use push

  await push.subscribe();                // asks for the permission and subscribes this browser
  await push.unsubscribe(id);            // deletes the subscription
}
```

It resolves with:

- the module, once it found out whether this browser is subscribed,
- the module with `settings.error` set when push can't be used in this browser (for example, the service worker couldn't be registered),
- `null` on pages without the button or the list, or when `pos-push.js` couldn't be loaded.

Anything you add to `pos.modules.push` before `pos-push.js` is loaded is kept. The module also dispatches these events on `document`:

| Event | `event.detail` |
|---|---|
| `pos-push-initialized` | The module's settings. Prefer the `ready` promise, as a listener added later misses it |
| `pos-push-subscribed` | `id`, `subscription` (`{ "ok", "id" }`) |
| `pos-push-unsubscribed` | `id`, `subscription` (`{ "id" }`) |

## Example application

We recommend creating a [new Instance](https://partners.platformos.com/instances/new) and deploying this module as an application to get a better understanding of the basics and the functionality this module provides. When you install the module using `pos-cli modules install push_notifications`, only the contents of `modules/push_notifications` will be available in your project. The `app` directory is an example of how to use it in an application:

* **`app/views/layouts/application.liquid`**: renders the `init` partial, with the service worker from `app/assets/sw.js`.
* **`app/views/pages/settings.liquid`**: the subscribe button and the list of subscriptions.
* **`app/views/pages/index.liquid`** and **`app/views/pages/push_notifications/demo.liquid`**: a form to send a notification to the chosen users with `broadcast`.

To try it, deploy it, set the constants ([step 1](#1-generate-the-keys-and-store-them-as-constants)), register at `/users/new`, turn notifications on at `/settings` and send yourself a notification from `/`.

## Customizing

* **Texts**: overwrite `modules/push_notifications/public/translations/en.yml`, or add a translation file for your language.
* **Looks**: the button and the list use common-styling's CSS variables, see [its README](https://github.com/Platform-OS/pos-modules/blob/master/pos-module-common-styling/README.md). The toggle's states are classes on `.pos-push-toggle`: `pos-push-toggle-active` (ready), `pos-push-subscribed`, `pos-push-blocked` (the user blocked notifications), `pos-push-requires-install` and `pos-push-unavailable`.
* **The notification**: overwrite your copy of `sw.js`, for example to add actions or default icons.
* Any other file can be overwritten by following the guide on [overwriting a module file](https://documentation.platformos.com/developer-guide/modules/modules#overwriting-a-module-file).
