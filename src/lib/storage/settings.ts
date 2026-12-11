import { browser } from 'wxt/browser';
import type { Settings } from '../types';

export const SETTINGS_KEY = 'settings';

export const DEFAULT_SETTINGS: Settings = {
  baseUrl: 'https://openrouter.ai/api/v1',
  apiKey: '',
  model: '',
  effort: { autofill: 'low', answers: 'medium', tailoring: 'high' },
  instructions: {
    answers: "1 to 2 sentences. Plain, direct, first person. Name one real thing I did. No filler, don't restate the question.",
    tailoring: 'Keep every bullet to one line. Never invent experience or change numbers. Stay on one page.',
    coverLetters: 'Under 250 words. Plain and specific. Name the company and one reason I want this role. No clichés.',
  },
};

export async function getSettings(): Promise<Settings> {
  const stored = (await browser.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] as Partial<Settings> | undefined;
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    effort: { ...DEFAULT_SETTINGS.effort, ...stored?.effort },
    instructions: { ...DEFAULT_SETTINGS.instructions, ...stored?.instructions },
  };
}

export async function saveSettings(s: Settings): Promise<void> {
  await browser.storage.local.set({ [SETTINGS_KEY]: s });
}
