import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { cacheKeywords, getCachedKeywords, MAX_KEYWORD_CACHE, postingHash } from '../../../src/lib/storage/keywordCache';

const KEYWORDS = { title: '', company: '', location: '', high: [], low: [] };

beforeEach(() => {
  fakeBrowser.reset();
  vi.useRealTimers();
});

describe('keyword cache', () => {
  it('keeps at most 200 entries, dropping the oldest', async () => {
    vi.useFakeTimers();
    for (let i = 0; i < MAX_KEYWORD_CACHE + 2; i++) {
      vi.setSystemTime(1000 + i);
      await cacheKeywords(`hash${i}`, KEYWORDS);
    }
    const stored = (await fakeBrowser.storage.local.get('keywordCache')).keywordCache as Record<string, unknown>;
    expect(Object.keys(stored)).toHaveLength(200);
    expect(await getCachedKeywords('hash0')).toBeNull();
    expect(await getCachedKeywords('hash1')).toBeNull();
    expect(await getCachedKeywords('hash2')).toEqual(KEYWORDS);
    expect(await getCachedKeywords('hash201')).toEqual(KEYWORDS);
  });

  it('postingHash is a stable 64 character hex string', async () => {
    const hash = await postingHash('a posting');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await postingHash('a posting')).toBe(hash);
    expect(await postingHash('another')).not.toBe(hash);
  });
});
