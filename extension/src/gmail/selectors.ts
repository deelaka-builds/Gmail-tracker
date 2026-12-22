// EVERY Gmail-specific selector and UI string lives in this file. When Gmail changes its page,
// this is the only file to update; the health self-check (health.ts) reports which entry stopped
// matching.
//
// Sources: gmail.js 1.1.17 (MIT, github.com/KartikTalwar/gmail.js, published 2026-11-20), which
// maintains these selectors against live Gmail (api.dom.compose config, api.dom.email config,
// api.dom.visible_messages, observers), and the original samrathreddy/mail-tracker extension.
// Line references are to gmail.js src/gmail.js 1.1.17.

export const SEL = {
  /** Gmail's single-page app root (always present once Gmail has loaded). */
  appMain: 'div[role="main"]',

  // ---------- compose (new, reply, forward, pop-out) ----------
  /** Compose root. gmail.js L4024: compose element has class M9 (or AD for the window wrapper). */
  composeRoots: ['div.M9', 'div.AD', 'div[role="dialog"]', 'form.bAs'],
  /** Body editor. gmail.js L4265 body: div[contenteditable=true]:not([id=subject]); Gmail labels it role=textbox. */
  composeBody: 'div[contenteditable="true"][role="textbox"], div.Am.Al.editable[contenteditable="true"], div[contenteditable="true"][g_editable="true"]',
  /** Subject. gmail.js L4263-4264. */
  subject: 'input[name="subjectbox"], input[name="subject"]',
  /** Recipient chips in the "peoplekit" compose (gmail.js L4090: tr.bzf div[name] div[data-hovercard-id]). */
  recipientChipsByField: (field: 'to' | 'cc' | 'bcc') => `div[name="${field}"] [data-hovercard-id], div[name="${field}"] span[email]`,
  /** Older compose: hidden inputs per field (gmail.js L4094: .GS input[type=hidden]). */
  recipientHiddenByField: (field: 'to' | 'cc' | 'bcc') => `.GS input[type="hidden"][name="${field}"], input[type="hidden"][name="${field}"]`,
  /** Text the user typed but has not turned into a chip yet. gmail.js L4277 (peoplekit): div[name=to] input. */
  recipientInputByField: (field: 'to' | 'cc' | 'bcc') => `div[name="${field}"] input, textarea[name="${field}"]`,
  /** From selector (shows my own address). gmail.js L4269. */
  fromInput: 'input[name="from"]',
  /** Send button. gmail.js L4271: div.T-I.T-I-atl (excluding buttons other extensions add). */
  sendButton: 'div.T-I.T-I-atl[role="button"]:not(.gmailjscomposebutton)',
  sendButtonLabel: /^Send\b/i, // aria-label / data-tooltip start with "Send" (e.g. "Send ‪(Ctrl-Enter)‬")
  /** Row of the compose bottom toolbar that holds Send (where the tracking toggle goes). */
  sendToolbarRow: 'tr.btC',
  /** Draft id. gmail.js L4264 draft: input[name=draft]. */
  draftId: 'input[name="draft"]',
  /** Inline reply/forward lives inside .AO (gmail.js L4065 is_inline). */
  inlineComposeAncestor: '.AO',
  /** Quoted earlier messages in a reply / forward. */
  quoted: '.gmail_quote, blockquote.gmail_quote, div.gmail_extra',

  // ---------- compose menus ----------
  /** "More options" menu item that switches plain-text mode (a checkbox menu item). */
  plainTextMenuItem: '[role="menuitemcheckbox"]',
  plainTextLabel: /plain text mode/i,
  /** Schedule-send menu items and their confirm button (English UI). */
  menuItem: '[role="menuitem"]',
  scheduleSendLabel: /^schedule send$/i,
  scheduleDialog: '[role="dialog"]',
  scheduleOptionLabel: /(morning|afternoon|evening|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow)/i,

  // ---------- after Send ----------
  /** The "Message sent · Undo · View message" toast. gmail.js L3099-3108 (.b8.UC .vh); ids link_undo / link_vsm. */
  toast: '.b8 .vh, .bAq, [role="alert"]',
  /** Gmail's modal confirms and alerts (e.g. "Send this message without a subject?"). Gmail renders them as
   *  role="alertdialog" in a .Kj-JD box. Not yet seen on the user's real Gmail: BLOCKERS check 5. */
  gmailAlert: '[role="alertdialog"], div.Kj-JD',
  /** The compose's own "Discard draft" (trash) and "Save & close" (X) buttons: using either means it was not sent. */
  composeDiscardOrClose: '[aria-label^="Discard draft"], [aria-label^="Save & close"]',
  undoLink: '#link_undo, [id="link_undo"]',
  undoLabel: /^undo$/i,
  viewMessageLink: '#link_vsm, [id="link_vsm"]',

  // ---------- message lists (Sent folder) ----------
  /** List rows. gmail.js L3962: tbody>tr.zA[role="row"]. */
  listRow: 'tr.zA',
  /** "To: name" cell in the Sent list carries span[email] (original extension; gmail.js L3964 *[email][name]). */
  rowRecipients: '.yW span[email], .yW [email]',
  rowRecipientsCell: '.yW',
  /** Subject text. original extension: .bog span; gmail.js L3965 *[role=link]. */
  rowSubject: '.bog, .y6',
  /** Thread id. gmail.js L3967: span[data-thread-id] ("#thread-f:1638..."); also data-legacy-thread-id. */
  rowThreadId: 'span[data-thread-id], [data-legacy-thread-id]',
  /** Date cell with full date in title (e.g. "Thu, Dec 18, 2026, 3:04 PM"). */
  rowDate: 'td.xW span[title], .xW span[title], span[title]',

  // ---------- conversation (thread) view ----------
  /** One displayed message. gmail.js L4303-4305: div.adn[data-legacy-message-id] / [data-message-id]. */
  threadMessage: 'div.adn',
  /** Message body. gmail.js L4467: div.a3s. */
  messageBody: 'div.a3s',
  /** Timestamp of a message. gmail.js L4470: span.g3. */
  messageDate: 'span.g3',
  /** Sender. gmail.js L4468: span[email].gD. */
  messageSender: 'span.gD[email]',
  /** Thread subject heading; gmail.js L514: h2[data-legacy-thread-id]. */
  threadHeading: 'h2[data-legacy-thread-id], h2.hP',
} as const;

/** Gmail proxies every message image as https://ciN.googleusercontent.com/...#<original URL>. */
export const GMAIL_IMAGE_PROXY_HOST = /(^|\.)googleusercontent\.com$/i;

/** Gmail's tab title: "Inbox (3) - me@example.com - Gmail". */
export const ACCOUNT_IN_TITLE = /\s-\s([^\s@]+@[^\s]+)\s-\s/;
