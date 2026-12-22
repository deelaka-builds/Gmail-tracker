import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS, validateSettings, applySettingsUpdate, trackingHosts } from '../src/shared/settings';

describe('settings', () => {
  it('defaults: tracking on, click tracking off, notifications on, nothing configured', () => {
    expect(DEFAULT_SETTINGS.trackByDefault).toBe(true);
    expect(DEFAULT_SETTINGS.trackClicksByDefault).toBe(false);
    expect(DEFAULT_SETTINGS.notifications).toBe(true);
    expect(DEFAULT_SETTINGS.workerUrl).toBe('');
  });

  it('accepts an https Worker address and trims the trailing slash', () => {
    const r = validateSettings({ ...DEFAULT_SETTINGS, workerUrl: 'https://mail-tracker.someone.workers.dev/', password: 'pw' });
    expect(r.errors).toEqual({});
    expect(r.settings.workerUrl).toBe('https://mail-tracker.someone.workers.dev');
    expect(r.settings.trackingBase).toBe('https://mail-tracker.someone.workers.dev'); // defaults to the Worker address
  });

  it('allows http only for a local Worker on this computer', () => {
    expect(validateSettings({ ...DEFAULT_SETTINGS, workerUrl: 'http://127.0.0.1:8787', password: 'pw' }).errors).toEqual({});
    expect(validateSettings({ ...DEFAULT_SETTINGS, workerUrl: 'http://example.com', password: 'pw' }).errors.workerUrl).toMatch(/https/);
    expect(validateSettings({ ...DEFAULT_SETTINGS, workerUrl: 'ftp://x', password: 'pw' }).errors.workerUrl).toBeTruthy();
    expect(validateSettings({ ...DEFAULT_SETTINGS, workerUrl: 'https://x.workers.dev/some/path', password: 'pw' }).errors.workerUrl).toBeTruthy();
  });

  it('requires a password once a Worker address is set', () => {
    expect(validateSettings({ ...DEFAULT_SETTINGS, workerUrl: 'https://x.workers.dev', password: '' }).errors.password).toBeTruthy();
  });

  it('keeps the old tracking host when the tracking address moves to my own domain', () => {
    const before = validateSettings({ ...DEFAULT_SETTINGS, workerUrl: 'https://x.workers.dev', password: 'pw' }).settings;
    const after = applySettingsUpdate(before, { trackingBase: 'https://track.example.org' });
    expect(after.trackingBase).toBe('https://track.example.org');
    expect(after.pastTrackingHosts).toContain('x.workers.dev');
    expect(trackingHosts(after).sort()).toEqual(['track.example.org', 'x.workers.dev']);
  });
});
