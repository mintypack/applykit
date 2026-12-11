import { browser } from 'wxt/browser';

const KEY = 'master';

export interface Master {
  text: string;
  updatedAt: number;
}

export async function getMaster(): Promise<Master> {
  const stored = (await browser.storage.local.get(KEY))[KEY] as Partial<Master> | undefined;
  return { text: stored?.text ?? '', updatedAt: stored?.updatedAt ?? 0 };
}

export async function saveMaster(text: string): Promise<void> {
  await browser.storage.local.set({ [KEY]: { text, updatedAt: Date.now() } });
}
