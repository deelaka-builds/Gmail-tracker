// Gmail Tracker deploy launcher. Started by "Deploy Worker.cmd" (double-click) or
// "Run Worker locally.cmd". Everything it writes stays inside this folder.
//
//   node launcher/deploy.mjs            deploy to your Cloudflare account (opens a browser to sign in)
//   node launcher/deploy.mjs --dry-run  show every step and bundle the Worker, without signing in or uploading
//   node launcher/deploy.mjs --local    run the Worker on this computer (http://127.0.0.1:8787)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseDatabaseId, parseWorkerUrl, parseSecretNames, deployToml, randomSecret, isLoggedIn } from './lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const LOCAL = args.includes('--local');
const PORT = args.includes('--port') ? args[args.indexOf('--port') + 1] : '8787';
const DB_NAME = 'mail-tracker-db';
const BASE_TOML = join(root, 'worker', 'wrangler.toml');
const DEPLOY_TOML = join(root, 'worker', 'wrangler.deploy.toml');
const WRANGLER = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const ENV = {
  ...process.env,
  XDG_CONFIG_HOME: join(root, '.xdg'), // wrangler keeps its sign-in token here, inside this folder
  WRANGLER_SEND_METRICS: 'false',
  WRANGLER_HIDE_BANNER: 'true',
  npm_config_cache: join(root, '.npm-cache'),
};

const say = (s = '') => console.log(s);
const step = (n, s) => say(`\n[${n}] ${s}`);
function fail(msg) {
  say(`\nSTOPPED: ${msg}`);
  say('Nothing else was changed. Fix the problem above and double-click the launcher again.');
  process.exit(1);
}

/** Run wrangler, show its output live, and return it. */
function wrangler(argv, { input, quiet = false, interactive = false } = {}) {
  if (interactive) {
    const r = spawnSync(process.execPath, [WRANGLER, ...argv], { cwd: root, env: ENV, stdio: 'inherit' });
    return { status: r.status ?? 1, out: '' };
  }
  const r = spawnSync(process.execPath, [WRANGLER, ...argv], { cwd: root, env: ENV, encoding: 'utf8', input, maxBuffer: 32 * 1024 * 1024 });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  if (!quiet) process.stdout.write(out.replace(/^/gm, '    '));
  return { status: r.status ?? 1, out };
}

function ensureDependencies() {
  if (existsSync(WRANGLER)) return;
  step(0, 'Installing the tools this project needs (one time, into this folder)…');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const r = spawnSync(npm, ['ci', '--no-audit', '--no-fund'], { cwd: root, env: ENV, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0 || !existsSync(WRANGLER)) fail('Installing the tools failed (see above). Check your internet connection.');
}

async function askHidden(question) {
  process.stdout.write(question);
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    const chunks = [];
    for await (const c of stdin) chunks.push(c);
    return Buffer.concat(chunks).toString('utf8').split(/\r?\n/)[0];
  }
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((resolve) => {
    let v = '';
    const onData = (ch) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stdout.write('\n');
          return resolve(v);
        }
        if (c === '\u0003') process.exit(130);
        if (c === '\u0008' || c === '\u007f') {
          if (v.length) {
            v = v.slice(0, -1);
            process.stdout.write('\b \b');
          }
        } else {
          v += c;
          process.stdout.write('*');
        }
      }
    };
    stdin.on('data', onData);
  });
}

async function askYesNo(question, def = true) {
  const answer = (await askLine(`${question} ${def ? '[Y/n]' : '[y/N]'} `)).trim().toLowerCase();
  return answer ? answer.startsWith('y') : def;
}
async function askLine(question) {
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const a = await rl.question(question);
  rl.close();
  return a;
}

async function choosePassword() {
  for (;;) {
    const a = await askHidden('    Choose a password for your tracker (at least 12 characters): ');
    if (a.length < 12) {
      say('    Too short. Use at least 12 characters.');
      continue;
    }
    const b = await askHidden('    Type it again: ');
    if (a !== b) {
      say('    The two did not match. Try again.');
      continue;
    }
    return a;
  }
}

// ---------------- dry run ----------------

function dryRun() {
  say('Gmail Tracker deploy launcher: DRY RUN');
  say('This shows what a real deploy does, and checks that the Worker bundles. It signs in to nothing and uploads nothing.');
  const plan = [
    ['1', 'Sign in to Cloudflare', 'wrangler login   (opens your browser; you click "Allow")'],
    ['2', 'Create the database (only the first time)', `wrangler d1 create ${DB_NAME}`],
    ['3', 'Write worker/wrangler.deploy.toml with the database id', '(local file)'],
    ['4', 'Create or update the tables', 'wrangler d1 migrations apply DB --remote --config worker/wrangler.deploy.toml'],
    ['5', 'Ask you for a password (typed in this window, shown as *)', '(nothing sent yet)'],
    ['6', 'Publish the Worker', 'wrangler deploy --config worker/wrangler.deploy.toml'],
    ['7', 'Save the password, and a random link-signing key and IP salt (keys only the first time)', 'wrangler secret put DASHBOARD_PASSWORD / secret put LINK_KEY / secret put IP_SALT'],
    ['8', 'Print the Worker address and save it to "Worker address.txt"', '(local file)'],
  ];
  for (const [n, what, cmd] of plan) say(`  ${n}. ${what}\n       would run: ${cmd}`);
  step('check', 'Bundling the Worker exactly as a deploy would (wrangler deploy --dry-run)…');
  const outdir = join(root, '.tmp', 'deploy-dry-run');
  rmSync(outdir, { recursive: true, force: true });
  const r = wrangler(['deploy', '--dry-run', '--outdir', outdir, '--config', BASE_TOML], { quiet: false });
  if (r.status !== 0 || !existsSync(join(outdir, 'index.js'))) fail('The Worker did not bundle (see above).');
  say(`\nBundled the Worker: ${join(outdir, 'index.js')}`);
  say('\nDRY RUN: nothing was signed in to, created or uploaded.');
}

// ---------------- local mode ----------------

function localMode() {
  say('Gmail Tracker: running the Worker on this computer');
  const devVars = join(root, 'worker', '.dev.vars');
  if (!existsSync(devVars)) {
    writeFileSync(devVars, `DASHBOARD_PASSWORD=${randomSecret().slice(0, 20)}\nLINK_KEY=${randomSecret()}\nIP_SALT=${randomSecret()}\n`);
    say('Created worker/.dev.vars with a new local password and keys.');
  }
  const password = readFileSync(devVars, 'utf8').match(/DASHBOARD_PASSWORD=(.*)/)[1].trim();
  const persist = join(root, '.wrangler', 'local');
  mkdirSync(persist, { recursive: true });
  step(1, 'Preparing the local database…');
  const m = wrangler(['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', persist, '--config', BASE_TOML], { quiet: true });
  if (m.status !== 0) {
    process.stdout.write(m.out);
    fail('Could not prepare the local database.');
  }
  step(2, 'Starting the Worker…');
  const child = spawn(process.execPath, [WRANGLER, 'dev', '--config', BASE_TOML, '--ip', '127.0.0.1', '--port', PORT, '--persist-to', persist, '--show-interactive-dev-session=false'], { cwd: root, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let ready = false;
  const onOut = (d) => {
    const s = String(d);
    if (!ready && /Ready on|http:\/\/127\.0\.0\.1:\d+/.test(s)) {
      ready = true;
      say('\nLocal Worker is running.');
      say(`  Address: http://127.0.0.1:${PORT}`);
      say(`  Password: ${password}`);
      say(`  Dashboard: http://127.0.0.1:${PORT}/dashboard   (user name: anything, password as above)`);
      say('  Put the address and password into the extension settings to try it. Only this computer can reach it,');
      say('  so recipients\' opens are not recorded: deploy to Cloudflare for real tracking.');
      say('  Stop: close this window.');
    }
    if (/\[(open|click)\]/.test(s)) process.stdout.write(s.replace(/^/gm, '  log: '));
    if (/error/i.test(s) && !ready) process.stdout.write(s);
  };
  child.stdout.on('data', onOut);
  child.stderr.on('data', onOut);
  const stop = () => child.kill();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('exit', stop);
  child.on('exit', (code) => process.exit(code ?? 0));
}

// ---------------- real deploy ----------------

async function realDeploy() {
  say('Gmail Tracker: deploy your tracking Worker to Cloudflare (free plan)');
  say('Everything happens in your own Cloudflare account. Close this window at any time to stop.');

  step(1, 'Signing in to Cloudflare…');
  let who = wrangler(['whoami'], { quiet: true });
  if (!isLoggedIn(who.out)) {
    say('    Your browser will open. Sign in to Cloudflare (or create a free account) and click "Allow".');
    const r = wrangler(['login'], { interactive: true });
    who = wrangler(['whoami'], { quiet: true });
    if (r.status !== 0 || !isLoggedIn(who.out)) fail('Signing in to Cloudflare did not finish.');
  }
  say('    Signed in.');

  step(2, 'Database…');
  const list = wrangler(['d1', 'list', '--json'], { quiet: true });
  let dbId = parseDatabaseId(list.out, DB_NAME);
  if (dbId) say(`    Using your existing database "${DB_NAME}".`);
  else {
    const c = wrangler(['d1', 'create', DB_NAME]);
    dbId = parseDatabaseId(c.out);
    if (c.status !== 0 || !dbId) fail('Could not create the database (see above).');
    say(`    Created database "${DB_NAME}".`);
  }

  step(3, 'Writing worker/wrangler.deploy.toml…');
  writeFileSync(DEPLOY_TOML, deployToml(readFileSync(BASE_TOML, 'utf8'), dbId));

  step(4, 'Creating or updating the tables…');
  const mig = wrangler(['d1', 'migrations', 'apply', 'DB', '--remote', '--config', DEPLOY_TOML], { input: 'y\n' });
  if (mig.status !== 0) fail('Could not set up the tables (see above).');

  step(5, 'Password and keys…');
  const secrets = parseSecretNames(wrangler(['secret', 'list', '--config', DEPLOY_TOML], { quiet: true }).out);
  const put = (name, value) => {
    const r = wrangler(['secret', 'put', name, '--config', DEPLOY_TOML], { input: value, quiet: true });
    if (r.status !== 0) {
      process.stdout.write(r.out);
      fail(`Could not save ${name}.`);
    }
  };
  // The Worker must exist before secrets can be attached; on the very first deploy, publish first.
  const firstDeploy = secrets.length === 0;
  let password = null;
  if (!secrets.includes('DASHBOARD_PASSWORD') || (await askYesNo('    A password is already set. Change it?', false))) password = await choosePassword();

  step(6, 'Publishing the Worker…');
  const dep = wrangler(['deploy', '--config', DEPLOY_TOML]);
  const url = parseWorkerUrl(dep.out);
  if (dep.status !== 0 || !url) {
    if (/workers\.dev subdomain/i.test(dep.out)) fail('Your account needs a workers.dev subdomain: open dash.cloudflare.com > Workers & Pages once, pick a subdomain, then run this again.');
    fail('Publishing failed (see above).');
  }
  if (password) put('DASHBOARD_PASSWORD', password);
  // Never replace these once set: old tracked links and IP hashes depend on them.
  if (!secrets.includes('LINK_KEY')) put('LINK_KEY', randomSecret());
  if (!secrets.includes('IP_SALT')) put('IP_SALT', randomSecret());
  say(firstDeploy ? '    Password and keys saved.' : '    Keys kept; password ' + (password ? 'changed.' : 'unchanged.'));

  const health = await fetch(`${url}/health`).then((r) => r.ok, () => false);
  writeFileSync(join(root, 'Worker address.txt'), `${url}\n`);
  say('\nDone.');
  say(`  Your Worker address: ${url}`);
  say(`  Dashboard: ${url}/dashboard   (user name: anything, password: the one you chose)`);
  say(`  Health check: ${health ? 'answering' : 'not answering yet (new addresses can take a minute)'}`);
  say('  The address is saved in "Worker address.txt" in this folder.');
  say('  Next: open the extension settings in Brave and paste the address and your password.');
}

ensureDependencies();
if (DRY) dryRun();
else if (LOCAL) localMode();
else await realDeploy().catch((e) => fail(e instanceof Error ? e.message : String(e)));
