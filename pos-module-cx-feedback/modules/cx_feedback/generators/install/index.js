import Generator from 'yeoman-generator';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

// Install generator for cx_feedback (Technical PRD §12, CX-09). Every step
// looks at what is already there first, so running it twice changes nothing.
// The Anthropic API key never appears on a command line (the process list
// shows those to other users of the machine): it goes to the instance in a
// GraphQL file readable only by the current user, deleted as soon as pos-cli
// has sent it. It is never printed or logged.

const privateDirs = new Set();
const removePrivateDirs = () => privateDirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
process.on('exit', removePrivateDirs);
['SIGINT', 'SIGTERM'].forEach((signal) => process.once(signal, () => {
  removePrivateDirs();
  process.exit(130);
}));

const KEY_CONSTANT = 'modules/cx_feedback/ANTHROPIC_API_KEY';
const PROPERTY_KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;
const TZ_RE = /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/;

const ACCESS_HOOK = `{% doc %}
  Who may open /cx-feedback (cx_feedback install generator). Return true to
  allow; anything else (or no hook) answers 404.
  @param {object} params - { user, permission }
{% enddoc %}
{% liquid
  # Example: allow your back-office users. Replace with the host's own check.
  return false
%}
`;

export default class extends Generator {
  constructor(args, opts) {
    super(args, opts);
    this.description = 'Set up CX Feedback: Anthropic API key, model, property keys, time zone, starter dictionary, nightly stats';
  }

  initializing() {
    this.accessHook = this.destinationPath('app/lib/hooks/hook_cx_feedback_can_access.liquid');
    this.environments = this._readEnvironments();
  }

  _readEnvironments() {
    try {
      const output = execFileSync('pos-cli', ['env', 'list'], { cwd: this.destinationPath(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      return [...output.matchAll(/^-\s+\[([^\]]+)\]/gm)].map((m) => m[1]);
    } catch (e) {
      console.log(`Could not list pos-cli environments (${e.message.split('\n')[0]}).`);
      return [];
    }
  }

  _constants(env) {
    const output = execFileSync('pos-cli', ['constants', 'list', env], { cwd: this.destinationPath(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return new Set([...output.matchAll(/^(\S+)\s/gm)].map((m) => m[1]));
  }

  _liquid(env, code) {
    const output = execFileSync('pos-cli', ['exec', 'liquid', env, code], { cwd: this.destinationPath(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const json = output.slice(output.indexOf('{'), output.lastIndexOf('}') + 1);
    return JSON.parse(json);
  }

  _settings(env) {
    return this._liquid(env, `{% liquid
  function s = 'modules/cx_feedback/helpers/settings'
  echo s | json | html_safe
%}`);
  }

  async prompting() {
    this.answers = {};
    const ask = async (question) => Object.assign(this.answers, await this.prompt([question]));
    if (!fs.existsSync(this.accessHook)) {
      await ask({ type: 'confirm', name: 'accessHook', default: true, message: 'Create app/lib/hooks/hook_cx_feedback_can_access.liquid (who may open /cx-feedback)?' });
    }
    if (this.environments.length === 0) {
      console.log('No pos-cli environments found: run `pos-cli env add`, deploy, and run this generator again.');
      return;
    }
    await ask({ type: 'list', name: 'environment', message: 'Environment to set up (deploy the app with cx_feedback there first):', choices: [...this.environments, { name: 'Skip the environment steps', value: '' }] });
    const env = this.answers.environment;
    if (!env) return;

    try {
      this.current = this._settings(env);
      this.constants = this._constants(env);
    } catch (e) {
      console.log(`\nCould not read cx_feedback on "${env}" (${e.message.split('\n')[0]}). Deploy the app there first, then run this generator again.`);
      this.answers.environment = '';
      return;
    }

    if (!this.constants.has(KEY_CONSTANT)) {
      await ask({ type: 'password', name: 'apiKey', mask: '*', message: 'Anthropic API key (your own account; leave empty to add it later):' });
    } else {
      await ask({ type: 'confirm', name: 'replaceKey', default: false, message: 'An Anthropic API key is set. Replace it?' });
      if (this.answers.replaceKey) await ask({ type: 'password', name: 'apiKey', mask: '*', message: 'New Anthropic API key:' });
    }
    await ask({ type: 'input', name: 'model', default: this.current.model || 'claude-haiku-5-5', message: 'Model:' });
    await ask({ type: 'input', name: 'timezone', default: this.current.timezone || 'UTC', message: 'Time zone for days in analytics (IANA name):', validate: (v) => TZ_RE.test(v.trim()) || 'Enter an IANA time zone such as America/New_York' });

    const existing = (this.current.property_keys || []).map((p) => `${p.key}:${p.label}`).join(', ');
    await ask({
      type: 'input', name: 'properties', default: existing,
      message: 'Review properties to keep, as key:Label pairs separated by commas (e.g. ward:Ward, permit:Permit):',
      validate: (v) => v.trim() === '' || v.split(',').every((pair) => PROPERTY_KEY_RE.test(pair.split(':')[0].trim())) || 'Keys: lower-case letters, digits and _',
    });
  }

  writing() {
    if (this.answers.accessHook) {
      fs.mkdirSync(path.dirname(this.accessHook), { recursive: true });
      fs.writeFileSync(this.accessHook, ACCESS_HOOK);
      console.log('Wrote app/lib/hooks/hook_cx_feedback_can_access.liquid; fill in your access rule and deploy.');
    }
  }

  _privateGraphql(env, text) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-feedback-install-'));
    privateDirs.add(dir);
    const file = path.join(dir, 'operation.graphql');
    try {
      fs.writeFileSync(file, text, { mode: 0o600 });
      execFileSync('pos-cli', ['exec', 'graphql', env, '-f', file], { cwd: this.destinationPath(), stdio: ['ignore', 'ignore', 'inherit'] });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      privateDirs.delete(dir);
    }
  }

  end() {
    const env = this.answers.environment;
    if (!env) {
      console.log('\nDone. Deploy the app, then run this generator again for each environment.');
      return;
    }
    try {
      const key = (this.answers.apiKey || '').trim();
      if (key) {
        this._privateGraphql(env, `mutation { constant_set(name: ${JSON.stringify(KEY_CONSTANT)}, value: ${JSON.stringify(key)}) { name } }`);
        console.log(`Set constant ${KEY_CONSTANT}.`);
      }
      const propertyKeys = (this.answers.properties || '').split(',').map((pair) => pair.trim()).filter(Boolean).map((pair) => {
        const [k, ...rest] = pair.split(':');
        const label = rest.join(':').trim() || k.trim();
        return { key: k.trim(), label };
      });
      const settings = { model: this.answers.model.trim(), timezone: this.answers.timezone.trim(), property_keys: propertyKeys };
      // JSON inside a single-quoted Liquid string: quotes in labels are dropped
      const json = JSON.stringify(settings).replace(/'/g, '’');
      const done = this._liquid(env, `{% liquid
  assign settings = '${json}' | parse_json
  function done = 'modules/cx_feedback/commands/install/apply', settings: settings
  echo done | json | html_safe
%}`);
      console.log(`Settings written: ${done.settings_written.join(', ') || 'none (unchanged)'}; starter topics created: ${done.topics_created}; surveys migration: ${(done.surveys && done.surveys.status) || 'n/a'}; nightly stats at ${done.nightly}.`);
    } catch (e) {
      console.error(`\nSetting up "${env}" failed: ${e.message.split('\n')[0]}\nFix the cause and run the generator again; finished steps are skipped.`);
      return;
    }
    console.log(`
Next steps in the host app (see the module README, "Host contract"):
  1. app/lib/hooks/hook_cx_feedback_can_access.liquid: return true for the users who may see CX Feedback.
  2. Where a review is created or changed, call
       function r = 'modules/cx_feedback/commands/reviews/upsert', object: review
     and where it is deleted, call 'modules/cx_feedback/commands/reviews/remove' (source, external_id).
  3. Existing reviews: call 'modules/cx_feedback/commands/install/import_started', upsert every review
     (paged), then 'modules/cx_feedback/commands/install/import_finished' (rebuilds stats, starts the backfill).
  4. Navigation: link to /cx-feedback/reviews, /cx-feedback/analytics/drivers and /cx-feedback/dictionary.`);
  }
};
