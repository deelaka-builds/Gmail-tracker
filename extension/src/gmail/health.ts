// Gmail-structure self-check. Each check runs only when the part of Gmail it covers is on screen,
// so a missing compose is not reported as broken while no compose is open.
import { SEL } from './selectors';
import { findComposes, findSendButton } from './dom';

export interface HealthFailure {
  name: string;
  detail: string;
}
export interface HealthResult {
  ok: boolean;
  checked: string[];
  failures: HealthFailure[];
}

export function runHealthCheck(doc: Document): HealthResult {
  const checked: string[] = [];
  const failures: HealthFailure[] = [];
  const check = (name: string, ok: boolean, detail: string) => {
    checked.push(name);
    if (!ok) failures.push({ name, detail });
  };

  check('app.main', !!doc.querySelector(SEL.appMain), `Gmail's main area (${SEL.appMain}) not found.`);

  // A compose is "on screen" if Gmail's compose root or a subject box is present, even if our body selector broke.
  const composes = findComposes(doc);
  const looseCompose = doc.querySelector(`${SEL.subject}, div.M9, div.AD`);
  if (composes.length > 0 || looseCompose) {
    const c = composes[0] ?? (looseCompose!.closest(SEL.composeRoots.join(',')) as HTMLElement | null) ?? doc.body;
    check('compose.body', !!c.querySelector(SEL.composeBody), 'Compose body editor not found (composeBody).');
    check('compose.subject', !!c.querySelector(SEL.subject), 'Compose subject box not found (subject).');
    check('compose.sendButton', !!findSendButton(c), 'Send button not found (sendButton).');
    check(
      'compose.recipients',
      !!c.querySelector(`div[name="to"], ${SEL.recipientHiddenByField('to')}, textarea[name="to"]`),
      'Recipient field not found (recipientChipsByField).',
    );
  }

  const rows = doc.querySelectorAll(SEL.listRow);
  if (rows.length > 0) {
    const r = rows[0];
    check('list.subject', !!r.querySelector(SEL.rowSubject), 'Subject cell in message list not found (rowSubject).');
    check('list.recipients', !!r.querySelector(SEL.rowRecipientsCell), 'Recipient cell in message list not found (rowRecipientsCell).');
  }

  const msgs = doc.querySelectorAll(SEL.threadMessage);
  if (msgs.length > 0) check('thread.body', !!msgs[0].querySelector(SEL.messageBody), 'Message body in conversation view not found (messageBody).');

  return { ok: failures.length === 0, checked, failures };
}
