Summary: workerd refuses to start if the Worker's main module has a named export that isn't a handler. The Vitest workers pool does not catch this, so always smoke-test with `wrangler dev` too.

`wrangler dev` failed with "Incorrect type for map entry 'VERSION': the provided value is not of type 'function or ExportedHandler'". The cause was `export const VERSION` in `worker/src/index.ts`.

The Vitest integration (`@cloudflare/vitest-plugin` 1.13) imports the module through Vite and does not validate entrypoints. All 61 tests passed while the real runtime would not start.

Fix: `index.ts` now only re-exports the default handler. Shared helpers live in `app.ts`.

Rule: every final check includes the `wrangler dev` smoke run (`tests/smoke/request-log.mjs`), not only Vitest.
