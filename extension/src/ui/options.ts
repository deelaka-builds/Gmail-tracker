import { DEFAULT_SETTINGS, applySettingsUpdate, validateSettings, type Settings } from '../shared/settings';
import type { Reply, Request } from '../shared/messages';

const ask = <T = object>(r: Request) => chrome.runtime.sendMessage(r) as Promise<Reply<T>>;
const form = document.getElementById('form') as HTMLFormElement;
const TEXT: (keyof Settings)[] = ['workerUrl', 'password', 'trackingBase'];
const BOOL: (keyof Settings)[] = ['trackByDefault', 'trackClicksByDefault', 'notifications', 'notifyUncertain'];

let current: Settings = { ...DEFAULT_SETTINGS };

function input(name: string) {
  return form.elements.namedItem(name) as HTMLInputElement;
}

function fill(s: Settings) {
  input('workerUrl').value = s.workerUrl;
  input('password').value = s.password;
  input('trackingBase').value = s.trackingBase && s.trackingBase !== s.workerUrl ? s.trackingBase : '';
  for (const k of BOOL) input(k).checked = s[k] as boolean;
  document.getElementById('pastHosts')!.textContent = s.pastTrackingHosts.length ? `Still recognised from before: ${s.pastTrackingHosts.join(', ')}` : '';
}

function read(): Settings {
  const v: Settings = { ...current };
  for (const k of TEXT) (v as unknown as Record<string, string>)[k] = input(k).value.trim();
  for (const k of BOOL) (v as unknown as Record<string, boolean>)[k] = input(k).checked;
  return v;
}

function showErrors(errors: Partial<Record<keyof Settings, string>>) {
  for (const k of TEXT) {
    const f = document.getElementById(`f-${k}`)!;
    const msg = errors[k] || '';
    f.classList.toggle('bad', !!msg);
    f.querySelector('.err')!.textContent = msg;
    input(k).setAttribute('aria-invalid', String(!!msg));
  }
}

async function save(): Promise<boolean> {
  const v = read();
  const { errors } = validateSettings(v);
  showErrors(errors);
  if (Object.keys(errors).length) return false;
  const next = applySettingsUpdate(current, v);
  await chrome.storage.local.set({ settings: next });
  current = next;
  fill(current);
  const saved = document.getElementById('saved')!;
  saved.textContent = 'Saved';
  setTimeout(() => (saved.textContent = ''), 2500);
  return true;
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  void save();
});

document.getElementById('test')!.addEventListener('click', async () => {
  const out = document.getElementById('testResult')!;
  out.className = 'small';
  out.textContent = 'Checking…';
  if (!(await save())) {
    out.textContent = '';
    return;
  }
  const r = await ask<{ version: string; plan: string }>({ t: 'testConnection' });
  out.className = `small ${r.ok ? 'ok' : 'bad'}`;
  out.textContent = r.ok ? `Connected (Worker ${r.version}, ${r.plan} plan).` : r.message;
});

void chrome.storage.local.get('settings').then((got) => {
  current = { ...DEFAULT_SETTINGS, ...(got.settings || {}) };
  fill(current);
});
