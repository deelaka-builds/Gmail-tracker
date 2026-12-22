// Pure helpers for the deploy launcher (tested in tests/launcher).
import { randomBytes } from 'node:crypto';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Database id from `wrangler d1 create` output (toml or json style), or from `d1 list --json` by name. */
export function parseDatabaseId(output, name) {
  if (name) {
    try {
      const list = JSON.parse(output.slice(output.indexOf('[')));
      const hit = Array.isArray(list) ? list.find((d) => d && d.name === name) : null;
      return hit ? hit.uuid || hit.database_id || null : null;
    } catch {
      return null;
    }
  }
  const m = output.match(new RegExp(`database_id"?\\s*[:=]\\s*"(${UUID.source})"`, 'i'));
  return m ? m[1] : null;
}

export function parseWorkerUrl(output) {
  const m = output.match(/https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.workers\.dev\b/i);
  return m ? m[0] : null;
}

export function parseSecretNames(output) {
  return [...output.matchAll(/"name"\s*:\s*"([A-Z0-9_]+)"/g)].map((m) => m[1]);
}

export function deployToml(baseToml, databaseId) {
  return (
    '# Written by the deploy launcher for your Cloudflare account. Safe to delete; it is rewritten on the next deploy.\n' +
    baseToml.replace(/database_id = "[^"]*"/, `database_id = "${databaseId}"`)
  );
}

export function randomSecret() {
  return randomBytes(32).toString('base64url');
}

export function isLoggedIn(whoamiOutput) {
  return /logged in/i.test(whoamiOutput) && !/not authenticated/i.test(whoamiOutput);
}
