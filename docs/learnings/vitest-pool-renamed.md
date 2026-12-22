Summary: `@cloudflare/vitest-pool-workers` was renamed to `@cloudflare/vitest-plugin` (1.x). Use `cloudflareTest()` and `readD1Migrations()` from the new package.

npm marks 0.23.0 of the old package as deprecated ("will not receive future updates").

The new package exposes `cloudflareTest({ wrangler: { configPath }, miniflare: {...} })` as a Vite plugin.

Test files import `env` from `cloudflare:workers` and helpers (`createExecutionContext`, `applyD1Migrations`, ...) from `cloudflare:test`.

On Windows, resolve the config folder with `fileURLToPath(import.meta.url)`. `new URL(...).pathname` keeps `%20` for spaces, and `readD1Migrations` then fails with "No migrations present".
