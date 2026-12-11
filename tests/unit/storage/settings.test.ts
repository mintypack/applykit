import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { DEFAULT_SETTINGS, getSettings, saveSettings } from '../../../src/lib/storage/settings';

describe('settings storage', () => {
  beforeEach(() => fakeBrowser.reset());

  it('returns defaults when nothing saved', async () => {
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('merges saved settings over defaults', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, model: 'x' });
    const loaded = await getSettings();
    expect(loaded.model).toBe('x');
    expect(loaded.effort.tailoring).toBe('high');
  });

  it('fills fields missing from older saved data', async () => {
    await fakeBrowser.storage.local.set({ settings: { model: 'y', effort: { autofill: 'high' } } });
    const loaded = await getSettings();
    expect(loaded.model).toBe('y');
    expect(loaded.effort).toEqual({ autofill: 'high', answers: 'medium', tailoring: 'high' });
    expect(loaded.instructions).toEqual(DEFAULT_SETTINGS.instructions);
  });
});
