# Mail Tracker (personal)

Know when someone opens an email you send from Gmail, or clicks one of its links — hosted on your own free Cloudflare account with no branding or third-party tracking.

- **✓** in Gmail means the email was sent. **✓✓** in blue means it was opened.
- Browser notification for each real open or click.
- Per-email history: every open and click, with time, device, and location.
- Nothing visible is added to your emails: no logo, signature, or footer. The only addition is one invisible 1×1 image, plus tracked links when you switch link tracking on for that email.
- All tracking data stays in your own free Cloudflare account and in your browser.

There are two parts:
- the **Worker**, a small web service in your Cloudflare account that records opens and clicks;
- the **extension** for Brave or Chrome (Manifest V3), which adds tracking to Gmail.

---

## Prerequisites

- [Node.js LTS](https://nodejs.org/) installed on your computer.
- A free [Cloudflare](https://dash.cloudflare.com/) account.
- **Brave** or **Chrome** (version 120 or newer).

## Download

- Click the green **Code** button on GitHub → **Download ZIP**, then extract the folder, **or**
- Clone the repository with `git clone`.

---

## 1. Deploy the Worker to your Cloudflare account (once)

**On Windows:**
1. Open the extracted folder and double-click **`Deploy Worker.cmd`**. A console window opens (the first run installs project dependencies automatically).
2. Your browser opens on Cloudflare. Sign in (or create a free account) and click **Allow**.
3. Go back to the console window. When asked, type a password for your tracker (at least 12 characters), press Enter, then type it again. Keep this password: the extension needs it.
4. Wait until the window says **Done** and shows your Worker address, for example `https://mail-tracker.yourname.workers.dev`. The address is also saved locally in **`Worker address.txt`**.
5. Press any key to close the window.

**On macOS or Linux:**
Run `node launcher/deploy.mjs` from the project folder and follow the same prompts.

If the launcher says your account needs a *workers.dev subdomain*:
1. Open https://dash.cloudflare.com and click **Workers & Pages**.
2. Choose a subdomain.
3. Run the launcher again.

Running the launcher again later is safe. It keeps your data and signing keys, and asks whether you want to change the password.

## 2. Load the extension in Brave or Chrome (once)

1. Open **`brave://extensions`** (in Brave) or **`chrome://extensions`** (in Chrome).
2. Switch on **Developer mode** (top right).
3. Click **Load unpacked** and choose the **`extension-unpacked`** folder inside this repository.
4. The extension's **settings page** opens. Fill it in:
   - **Worker address**: paste the address from step 1.
   - **Password**: the password you chose.
   - Click **Test connection**. It should say **Connected**.
   - Click **Save**.
5. Optional: click the puzzle-piece icon in your browser's toolbar and pin **Mail Tracker**.
6. Reload any Gmail tab that was already open.

## 3. Use it

- **Compose an email as usual.** A **✓✓ Tracked** button appears next to **Send**.
  - Click it to switch tracking off (or on) for this one email.
  - **Links not tracked / Links tracked** switches link-click tracking for this email. It is off by default.
- **In the Sent folder, and inside conversations,** each tracked email shows a mark:
  - **✓** sent, not opened yet;
  - **✓✓** (blue) opened;
  - **✓✓** (grey) *possibly* opened: a mail proxy or Apple Mail's privacy prefetch fetched the image, which often happens without the person reading;
  - **◷** scheduled;
  - **–** sent in plain-text mode, which cannot be tracked.
- **Click a mark** to see that email's full history. From there you can open it as a page, or in the dashboard.
- **Click the Mail Tracker icon** in the toolbar to see:
  - recent opens and clicks;
  - any warnings, for example *Worker not answering* or *Gmail's page has changed*;
  - a switch for the tracking default;
  - a link to the dashboard.
- **Dashboard:** open your Worker address followed by `/dashboard`, for example `https://mail-tracker.yourname.workers.dev/dashboard`. Your browser asks for a user name and a password: type anything as the user name, and your tracker password as the password.

### What counts as an open

Only **real** opens make the blue ✓✓ and send a notification. These do not count:
- **you**: opening your own sent email in Gmail (also when it is quoted in a reply), opening from your own internet connection within an hour of sending, and emails you send to yourself;
- **security scanners** that check links and images, such as Outlook Safe Links, Proofpoint, and Google's own servers: anything from the network of Google, Microsoft, Amazon, or another cloud or hosting provider, unless it is Gmail's image proxy fetching the image for a reader. Image fetches from Microsoft's network show as *possibly opened*: they can be an Outlook.com reader (through Microsoft's image proxy, which has no published signature) or a Safe Links scan;
- **Apple Mail privacy prefetch and mail proxies**: these appear as *possibly opened*;
- **anything that fetches the image within 2 minutes of sending**: mail servers and scanners do this right after delivery and cannot reliably be told from a person, so it shows as *possibly opened* ("arrived within moments of sending, likely an automated scan"). The tick turns blue at the next open after that window.

Each event in the history shows how it was classified and why.

### Group emails

When one email goes to several people, everyone receives the same email with the same image. An open therefore means *someone in this group* opened it; the tracker cannot say who. A later open from a place not seen in its earlier real opens is shown as *another recipient or forwarded*.

## Try it locally without Cloudflare (optional)

Double-click **`Run Worker locally.cmd`** on Windows (or run `node launcher/deploy.mjs --local` on macOS/Linux). It runs the Worker locally and prints an address (`http://127.0.0.1:8787`) and a password to put in the extension settings. Only your computer can reach it, so recipients' opens are not recorded — it is for trying the extension. Close the window to stop it.

## Use your own domain later (optional)

1. Add your domain to Cloudflare.
2. In the Cloudflare dashboard, go to **Workers & Pages → mail-tracker → Settings → Domains & Routes** and add a custom domain, for example `track.yourdomain.com`.
3. In the extension settings, put `https://track.yourdomain.com` in **Tracking address** and click **Save**.

Emails you sent before keep working: the old address stays live, and the extension still recognises it.

## Privacy

- **What the extension stores:** settings, a list of warnings, and recent notifications. These stay in your browser on your computer.
- **What the extension sends to your Worker:** only the subject, recipients, send time, the links you chose to track, and ids. It never reads or sends the body text of your emails. When **Links tracked** is on, each link's address goes to your Worker while you write (so the tracked link is ready at Send), even if you then don't send the email.
- **What your Worker stores:**
  - for each email, those same fields;
  - for each open or click: the time, browser and device, country and network, and a one-way HMAC hash of the IP address (never the address itself).
- **Retention:** records older than 365 days are deleted automatically.
- **Tracking addresses** contain only a random id (`/p/<random>.gif`, `/c/<sealed token>`). Recipients and their mail scanners can see these addresses, so they never contain an email address, a name, or a subject.

## Limits worth knowing

- **Gmail caches images.** Whether a second open by the same person reaches the Worker depends on Gmail. The Worker asks Gmail not to cache the image, but this is not guaranteed.
- **Gmail UI language:** detecting *Schedule send*, *Plain text mode*, and *Undo* relies on Gmail's English labels.
- **If Gmail changes its page,** the popup shows *Gmail's page has changed*. Emails still send normally; tracking may stop until the extension is updated.
- **If your Worker is down,** emails still send normally, untracked, and the popup lists them.
- **Changing the Worker's timings** (for example the one-hour "your own connection" window, `SENDER_IP_WINDOW_MINUTES`): edit `worker/wrangler.toml`, add a line under `[vars]` such as `SENDER_IP_WINDOW_MINUTES = "30"` (other variable names are listed in the file's comments), save, and run the deploy launcher again.

## For developers

```bash
npm install
npm run typecheck        # TypeScript check for Worker + extension
npm run test:worker      # Worker tests on Cloudflare's local runtime
npm run test:ext         # Extension unit tests
npm run test:e2e         # Playwright: unpacked extension + Gmail stand-in + local Worker
node --test tests/launcher/launcher.test.mjs
npm run build:ext        # Rebuild extension-unpacked/
```

## Licence

GNU Affero General Public License v3.0 — see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).  
Based on [mail-tracker](https://github.com/samrathreddy/mail-tracker) by Samrath Reddy.
