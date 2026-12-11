import { browser } from 'wxt/browser';
import type { Keywords } from '../types';

const KEY = 'keywordCache';
export const MAX_KEYWORD_CACHE = 200;

type Cache = Record<string, { keywords: Keywords; at: number }>;

// Writes run one after another so each read-modify-write sees the previous write
let queue: Promise<unknown> = Promise.resolve();

async function readCache(): Promise<Cache> {
  return ((await browser.storage.local.get(KEY))[KEY] as Cache | undefined) ?? {};
}

// SHA-256 of the posting text as lowercase hex
export async function postingHash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function getCachedKeywords(hash: string): Promise<Keywords | null> {
  return (await readCache())[hash]?.keywords ?? null;
}

// Stores the keywords and drops the entries with the oldest timestamps past the cap
export function cacheKeywords(hash: string, keywords: Keywords): Promise<void> {
  const run = async () => {
    const cache = { ...(await readCache()), [hash]: { keywords, at: Date.now() } };
    const newest = Object.entries(cache)
      .sort(([, a], [, b]) => b.at - a.at)
      .slice(0, MAX_KEYWORD_CACHE);
    await browser.storage.local.set({ [KEY]: Object.fromEntries(newest) });
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}
