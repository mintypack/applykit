import { browser } from 'wxt/browser';

export const MASTER_KEY = 'master';

export interface Master {
  text: string;
  updatedAt: number;
}

export async function getMaster(): Promise<Master> {
  const stored = (await browser.storage.local.get(MASTER_KEY))[MASTER_KEY] as Partial<Master> | undefined;
  return { text: stored?.text ?? '', updatedAt: stored?.updatedAt ?? 0 };
}

export async function saveMaster(text: string): Promise<void> {
  await browser.storage.local.set({ [MASTER_KEY]: { text, updatedAt: Date.now() } });
}

// Characters of the master a draft reads
export const DRAFT_LIMIT = 12000;
