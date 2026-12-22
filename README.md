# Gmail Tracker

Open and click tracking for email sent from Gmail. A Manifest V3 extension adds a 1x1 image and, optionally, redirect links to outgoing messages. A Cloudflare Worker records each request in D1 and classifies it. All data stays in the user's own Cloudflare account.

Based on [samrathreddy/mail-tracker](https://github.com/samrathreddy/mail-tracker) (AGPL-3.0). See [NOTICE.md](NOTICE.md).

## Components

| Path | Contents |
|---|---|
| `worker/` | Cloudflare Worker (TypeScript, D1): pixel, click redirect, API, dashboard |
| `extension/` | Extension source (TypeScript, bundled with esbuild) |
| `extension-unpacked/` | Built extension, loadable without a build step |
| `launcher/` | Deploy and local-run script used by the `.cmd` files |
| `tests/` | Playwright end-to-end suite and launcher tests |

## Requirements

- Node.js (CI uses version 24)
- Cloudflare account (free plan is sufficient)
- Brave or Chrome 120 or later

## Setup

### Worker

On Windows, run `Deploy Worker.cmd`. On other systems, run `node launcher/deploy.mjs`.

The script installs dependencies, signs in with `wrangler login`, creates the `mail-tracker-db` D1 database, applies migrations, asks for a dashboard password of at least 12 characters, deploys the Worker and sets the `DASHBOARD_PASSWORD`, `LINK_KEY` and `IP_SALT` secrets. It prints the Worker URL and writes it to `Worker address.txt`. Running it again keeps existing data and keys.

`node launcher/deploy.mjs --dry-run` bundles the Worker without signing in. `node launcher/deploy.mjs --local` runs it at `http://127.0.0.1:8787` (`Run Worker locally.cmd` on Windows). A local Worker cannot receive opens from recipients.

### Extension

1. Open `chrome://extensions` or `brave://extensions` and enable Developer mode.
2. Click Load unpacked and select `extension-unpacked/`.
3. On the settings page, enter the Worker URL and password, click Test connection, then Save.
4. Reload any open Gmail tabs.

## Usage

The compose window shows a tracking toggle next to Send. Tracking can be switched per email. Link tracking is off by default and is also set per email.

Tracked messages show a mark in the Sent list and inside threads. Clicking a mark opens that message's event history.

| Mark | Meaning |
|---|---|
| ✓ | Sent, no real open yet |
| ✓✓ (blue) | At least one real open |
| ✓✓ (grey) | Only uncertain opens |
| ◷ | Scheduled |
| Dash | Sent in plain-text mode, not trackable |

The dashboard is at `<worker-url>/dashboard` and uses HTTP Basic authentication with any username and the tracker password. The extension polls `/api/events` every 30 seconds and shows a browser notification for each real open or click.

## Classification

Rules are applied in order. The first match decides the class. Only `real` events produce a blue mark or a notification.

| Order | Condition | Class |
|---|---|---|
| 1 | HEAD request, missing user agent, or known bot user agent | bot |
| 2 | Draft preview, sender's own Gmail view (within 20 s of the extension's signal), email addressed to self, or sender's IP within 60 min of sending | self |
| 3 | Open less than 120 s after sending | proxy (uncertain) |
| 4 | Email security vendor network | bot |
| 5 | Microsoft network: image fetch / click | proxy (uncertain) / bot |
| 6 | Other cloud or hosting network without the provider's own mail-proxy signature | bot |
| 7 | Two or more different links within 5 s, or a click within 10 s of delivery | bot |
| 8 | Bare `Mozilla/5.0` user agent, or Apple network with a non-browser user agent | apple_mpp (uncertain) |
| 9 | GoogleImageProxy within 15 s of delivery, or Yahoo mail proxy | proxy (uncertain) |
| 10 | Anything else | real |

A real open from a country, network and device not seen in earlier real opens of the same message is flagged as possibly forwarded. Stored events are re-classified once after a deploy that changes the rules.

## Configuration

Variables go under `[vars]` in `worker/wrangler.toml`. Defaults below are for `PLAN = "free"`.

| Variable | Default | Effect |
|---|---|---|
| `PLAN` | `free` | `paid` raises retention and rate limits |
| `PIXEL_MODE` | `gif` | `empty` returns a zero-length body instead of a GIF |
| `RETENTION_DAYS` | 365 | Events older than this are deleted daily |
| `SENDER_IP_WINDOW_MINUTES` | 60 | Window in which the sender's IP counts as self |
| `SELF_WINDOW_SECONDS` | 20 | Window around the extension's self-view signal |
| `OPEN_SCAN_WINDOW_SECONDS` | 120 | Opens inside this window are uncertain; 0 disables |
| `PREFETCH_WINDOW_SECONDS` | 15 | Gmail proxy fetches inside this window are uncertain |
| `SCANNER_WINDOW_SECONDS` | 10 | Clicks inside this window are bot |
| `BURST_WINDOW_SECONDS` | 5 | Multi-link click burst window |
| `SETTLE_SECONDS` | 30 | Delay before an event is eligible for notification |
| `IP_RATE_PER_MINUTE` | 60 | Per-IP recording limit |
| `MAX_EVENTS_PER_MESSAGE_PER_HOUR` | 60 | Per-message recording limit |

After editing, run the deploy script again. To use a custom domain, add it to the Worker in the Cloudflare dashboard and set it as the Tracking address in the extension settings. Earlier `workers.dev` URLs keep working.

## Data stored

| Location | Data |
|---|---|
| Extension storage | Settings, warnings, recent notifications |
| Worker, per message | Subject, recipients, send time, tracked link URLs, random id |
| Worker, per event | Time, user agent, device, country, network (ASN), HMAC of the IP address |

The extension does not read or transmit message bodies. Pixel URLs contain a random 128-bit id. Click URLs contain an AES-GCM sealed token. With link tracking on, link URLs are sent to the Worker while composing, before the message is sent. The Worker has no third-party services, analytics or webhooks.

## Tests

| Suite | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | Pass |
| Worker, on workerd via `@cloudflare/vitest-plugin` | `npm run test:worker` | 88 / 88 |
| Extension unit, happy-dom | `npm run test:ext` | 53 / 53 |
| Launcher | `node --test tests/launcher/launcher.test.mjs` | Pass (CI) |
| End-to-end, Playwright against a Gmail stand-in page | `npm run test:e2e` | Not run in CI |

CI (`.github/workflows/ci.yml`) runs every suite except end-to-end on each push to `main`. `npm run build:ext` rebuilds `extension-unpacked/`. Classification fixtures in `worker/test/fixtures/recorded-headers.json` are reconstructed from published sources, not captured traffic.

## Limitations

- Gmail can serve a cached copy of the image, so repeat opens by the same reader may not reach the Worker. Neither `PIXEL_MODE` setting has been confirmed to force a re-fetch.
- Mail clients that block images record no open.
- A recipient who opens within 120 s of sending is recorded as uncertain.
- Outlook.com opens from Microsoft's network are recorded as uncertain because Microsoft publishes no proxy signature.
- Apple Mail Privacy Protection prefetches cannot be told apart from reads and are recorded as uncertain.
- One message carries one pixel, so opens of group emails cannot be attributed to a recipient.
- Forwarding between Gmail users is not detectable, since all Gmail proxy fetches come from Google's network.
- A recipient's Gmail open within 20 s of the sender viewing the same thread can be recorded as self.
- Detection of Schedule send, Plain text mode and Undo depends on Gmail's English UI labels.
- Gmail selectors come from gmail.js 1.1.17 and are tested against a stand-in page, not live Gmail. A Gmail markup change can stop tracking. The popup shows a warning when selectors stop matching.
- A send whose compose window stays open more than 4 s with no Gmail dialog is not recorded as sent.
- If the Worker is unreachable, the email is sent untracked and listed in the popup.
- Notifications arrive up to about one minute after an event (30 s settle delay plus 30 s polling).
- Only Brave and Chrome are supported. The `.cmd` launchers are Windows-only, and `launcher/deploy.mjs` has only been run on Windows.

## License

AGPL-3.0. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).
