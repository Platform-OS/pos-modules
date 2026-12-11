# pos-module-notifications

Notifications for platformOS applications: in-app, email and push, per-user channel choices, an admin panel for texts and rules, a delivery log with a daily digest, and campaigns (one message to many users, now or on a schedule) through SendGrid.

The application describes its notifications in files (triggers, recipient resolvers, groups, default texts, campaign audience fields) and fires one by calling its trigger file. The full documentation is in [modules/notifications/README.md](modules/notifications/README.md).

## This directory

- `modules/notifications/`: the module, the part that is distributed.
- `app/`: a small example application: one group for campaigns and one general group, a `welcome` trigger with its English texts, a `user` recipient resolver, a `role` campaign audience field, and the role permissions the module's pages check.
- `modules/<other>/`: dependencies installed by `pos-cli modules install --dev`; not tracked.

## Develop and test

```sh
pos-cli modules install --dev
pos-cli deploy <env>
pos-cli test run <env>
```

The module's tests are in `modules/notifications/public/lib/tests/` and run through the tests module. `campaigns_test` and `campaign_tools_test` send to SendGrid in sandbox mode, so they need the constant `modules/notifications/SENDGRID_API_KEY` set on the instance.

Fire the example notification to a user:

```liquid
{% function result = 'notifications/triggers/welcome', user_id: user.id, site_name: null, actor_user_id: null, definitions: null %}
```
