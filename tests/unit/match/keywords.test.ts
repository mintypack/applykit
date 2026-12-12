import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { chatJson } from '../../../src/lib/llm/client';
import { cleanKeywords, keywordsForPosting } from '../../../src/lib/match/keywords';

vi.mock('../../../src/lib/llm/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/lib/llm/client')>()),
  chatJson: vi.fn(),
}));

const ANSWER = { title: 'Dev', company: 'Acme', location: 'Remote', high: [{ term: 'Go', variants: [] }], low: [] };

beforeEach(() => {
  vi.restoreAllMocks();
  fakeBrowser.reset();
  vi.mocked(chatJson).mockReset();
  vi.mocked(chatJson).mockResolvedValue(ANSWER);
});

describe('cleanKeywords', () => {
  it("cleans the model's lists", () => {
    const high = Array.from({ length: 25 }, (_, i) => ({ term: `Skill${i}`, variants: [] }));
    const raw = {
      high: [{ term: 'Python', variants: ['py'] }, { term: 'x'.repeat(61), variants: [] }, { term: 7 }, ...high],
      low: [{ term: 'python', variants: [] }, { term: 'Kafka', variants: [] }],
    };
    const cleaned = cleanKeywords(raw);
    expect(cleaned.high).toHaveLength(20);
    expect(cleaned.high[0]).toEqual({ term: 'Python', variants: ['py'] });
    expect(cleaned.high.some((k) => k.term.length > 60)).toBe(false);
    expect(cleaned.low).toEqual([{ term: 'Kafka', variants: [] }]);
    expect(cleaned).toMatchObject({ title: '', company: '', location: '' });
  });

  it('trims and caps variants and drops empty terms', () => {
    const variants = ['  a ', 'b', 'c', 'd', 'e', 'f', 'g'];
    const cleaned = cleanKeywords({ high: [{ term: '  ', variants: [] }, { term: ' Rust ', variants }, { term: '', variants: [] }] });
    expect(cleaned.high).toEqual([{ term: 'Rust', variants: ['a', 'b', 'c', 'd', 'e'] }]);
  });

  it('empty lists throw the no-keywords message', () => {
    expect(() => cleanKeywords({ high: [], low: [] })).toThrow('The model found no keywords in this posting');
    expect(() => cleanKeywords('nope')).toThrow('The model found no keywords in this posting');
  });
});

describe('keywordsForPosting', () => {
  it('uses the cache', async () => {
    const posting = { title: 'Dev', text: 'cached posting' };
    await keywordsForPosting(posting);
    await keywordsForPosting(posting);
    expect(chatJson).toHaveBeenCalledTimes(1);
  });

  it('shares one request between concurrent calls', async () => {
    const posting = { title: 'Dev', text: 'concurrent posting' };
    await Promise.all([keywordsForPosting(posting), keywordsForPosting(posting)]);
    expect(chatJson).toHaveBeenCalledTimes(1);
  });

  it('still returns the keywords when the cache write fails', async () => {
    vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValue(new Error('quota'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const keywords = await keywordsForPosting({ title: 'Dev', text: 'uncacheable posting' });
    expect(keywords.high).toEqual([{ term: 'Go', variants: [] }]);
  });

  it('different text is a different entry', async () => {
    await keywordsForPosting({ title: 'Dev', text: 'one' });
    await keywordsForPosting({ title: 'Dev', text: 'two' });
    expect(chatJson).toHaveBeenCalledTimes(2);
    await keywordsForPosting({ title: 'Dev', text: 'one' });
    await keywordsForPosting({ title: 'Dev', text: 'two' });
    expect(chatJson).toHaveBeenCalledTimes(2);
  });
});
