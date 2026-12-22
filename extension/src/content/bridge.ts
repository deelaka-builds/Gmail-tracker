// Content script -> background. Every network call goes through the background service worker.
import type { Request, Reply } from '../shared/messages';

export async function ask<T = object>(req: Request): Promise<Reply<T>> {
  try {
    const r = (await chrome.runtime.sendMessage(req)) as Reply<T> | undefined;
    return r ?? { ok: false, error: 'no_reply', message: 'The extension did not answer.' };
  } catch (e) {
    // "Extension context invalidated" after the extension is reloaded: this tab needs a refresh.
    return { ok: false, error: 'extension_reloaded', message: e instanceof Error ? e.message : String(e) };
  }
}
