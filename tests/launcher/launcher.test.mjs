// C8: deploy launcher. Pure helpers, the dry run (bundles the Worker without uploading), and local mode.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseDatabaseId, parseWorkerUrl, parseSecretNames, deployToml, randomSecret, isLoggedIn } from '../../launcher/lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const deploy = join(root, 'launcher', 'deploy.mjs');

test('reads the new database id from both wrangler output styles', () => {
  const tomlStyle = '✅ Successfully created DB \'mail-tracker-db\'\n\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "mail-tracker-db"\ndatabase_id = "8f0c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b"\n';
  const jsonStyle = '{\n  "d1_databases": [\n    {\n      "binding": "DB",\n      "database_name": "mail-tracker-db",\n      "database_id": "11111111-2222-4333-8444-555555555555"\n    }\n  ]\n}';
  assert.equal(parseDatabaseId(tomlStyle), '8f0c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b');
  assert.equal(parseDatabaseId(jsonStyle), '11111111-2222-4333-8444-555555555555');
  assert.equal(parseDatabaseId('[{"uuid":"aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee","name":"mail-tracker-db"}]', 'mail-tracker-db'), 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  assert.equal(parseDatabaseId('[{"uuid":"aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee","name":"other-db"}]', 'mail-tracker-db'), null);
  assert.equal(parseDatabaseId('nothing here'), null);
});

test('reads the Worker address from deploy output', () => {
  const out = 'Uploaded mail-tracker (3.10 sec)\nDeployed mail-tracker triggers (1.02 sec)\n  https://mail-tracker.someone.workers.dev\n  schedule: 17 3 * * *\nCurrent Version ID: 1234';
  assert.equal(parseWorkerUrl(out), 'https://mail-tracker.someone.workers.dev');
  assert.equal(parseWorkerUrl('no url'), null);
});

test('reads which secrets already exist', () => {
  assert.deepEqual(parseSecretNames('[{"name":"DASHBOARD_PASSWORD","type":"secret_text"},{"name":"LINK_KEY","type":"secret_text"}]'), ['DASHBOARD_PASSWORD', 'LINK_KEY']);
  assert.deepEqual(parseSecretNames('[]'), []);
});

test('writes the deploy config with the real database id and keeps everything else', () => {
  const base = readFileSync(join(root, 'worker', 'wrangler.toml'), 'utf8');
  const out = deployToml(base, '8f0c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b');
  assert.match(out, /database_id = "8f0c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b"/);
  assert.doesNotMatch(out, /00000000-0000-0000-0000-000000000000/);
  assert.match(out, /main = "src\/index.ts"/);
  assert.match(out, /PLAN = "free"/);
  assert.match(out, /crons = \["17 3 \* \* \*"\]/);
});

test('generates strong random secrets (32 bytes, base64url)', () => {
  const a = randomSecret();
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, randomSecret());
});

test('tells logged-in from logged-out wrangler whoami output', () => {
  assert.equal(isLoggedIn('You are not authenticated. Please run `wrangler login`.'), false);
  assert.equal(isLoggedIn('👋 You are logged in with an OAuth Token, associated with the email someone@example.com.'), true);
});

test('dry run: plans every step, bundles the Worker, signs in to nothing and uploads nothing', () => {
  const r = spawnSync(process.execPath, [deploy, '--dry-run'], { cwd: root, encoding: 'utf8', timeout: 180_000, env: { ...process.env, NO_COLOR: '1' } });
  const out = r.stdout + r.stderr;
  console.log(out);
  assert.equal(r.status, 0, out);
  for (const step of ['wrangler login', 'd1 create mail-tracker-db', 'd1 migrations apply DB --remote', 'secret put DASHBOARD_PASSWORD', 'secret put LINK_KEY', 'secret put IP_SALT', 'wrangler deploy']) assert.ok(out.includes(step), `plan mentions ${step}`);
  assert.match(out, /Bundled the Worker: .*index\.js/);
  assert.ok(existsSync(join(root, '.tmp', 'deploy-dry-run', 'index.js')));
  assert.match(out, /DRY RUN: nothing was signed in to, created or uploaded/);
});

test('local mode: runs the Worker on this computer and prints its address and password', async () => {
  const child = spawn(process.execPath, [deploy, '--local', '--port', '8797'], { cwd: root, env: { ...process.env, NO_COLOR: '1' } });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  try {
    const deadline = Date.now() + 120_000;
    while (!/Stop: close this window/.test(out) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 500));
    console.log(out.split('\n').filter((l) => /Local Worker|Address|Password|Dashboard|Stop/.test(l)).join('\n'));
    assert.match(out, /Address: http:\/\/127\.0\.0\.1:8797/);
    assert.match(out, /Password: \S+/);
    const h = await fetch('http://127.0.0.1:8797/health');
    assert.equal(h.status, 200);
    const pw = out.match(/Password: (\S+)/)[1];
    const ping = await fetch('http://127.0.0.1:8797/api/ping', { headers: { Authorization: `Bearer ${pw}` } });
    assert.equal(ping.status, 200);
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 1500));
  }
});
