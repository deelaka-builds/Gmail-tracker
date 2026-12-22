// Starts a fresh local Worker for the end-to-end tests on 127.0.0.1:8790 (Cloudflare's local
// runtime via wrangler dev). State lives in .wrangler/e2e inside this folder and is wiped first.
import { spawn, spawnSync } from 'node:child_process';
import { rmSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const persist = join(root, '.wrangler', 'e2e');
const port = process.env.E2E_WORKER_PORT || '8790';
rmSync(persist, { recursive: true, force: true });
mkdirSync(persist, { recursive: true });
const env = { ...process.env, XDG_CONFIG_HOME: join(root, '.xdg'), WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', CI: '1', NO_D1_WARNING: 'true' };
const wrangler = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const cfg = join(root, 'worker', 'wrangler.toml');

const mig = spawnSync(process.execPath, [wrangler, 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', persist, '--config', cfg], { env, cwd: root, stdio: 'inherit' });
if (mig.status !== 0) process.exit(mig.status ?? 1);

// Short windows so a test does not wait 30 s for an event to "settle". Classification rules
// themselves are covered with production values in the Worker suite.
const vars = ['SETTLE_SECONDS:0', 'PREFETCH_WINDOW_SECONDS:0', 'OPEN_SCAN_WINDOW_SECONDS:0', 'SCANNER_WINDOW_SECONDS:0', 'IP_RATE_PER_MINUTE:10000', 'MAX_EVENTS_PER_MESSAGE_PER_HOUR:10000'];
const child = spawn(process.execPath, [wrangler, 'dev', '--config', cfg, '--ip', '127.0.0.1', '--port', port, '--persist-to', persist, '--show-interactive-dev-session=false', ...vars.flatMap((v) => ['--var', v])], { env, cwd: root, stdio: 'inherit' });
const stop = () => child.kill();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('exit', stop);
child.on('exit', (code) => process.exit(code ?? 0));
