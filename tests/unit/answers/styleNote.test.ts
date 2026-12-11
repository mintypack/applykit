import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { learnStyleNote, mergeNotes } from '../../../src/lib/answers/styleNote';
import { chatJson, chatText } from '../../../src/lib/llm/client';
import { DEFAULT_SETTINGS } from '../../../src/lib/storage/settings';
import type { MemoryNote } from '../../../src/lib/types';

vi.mock('../../../src/lib/llm/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/lib/llm/client')>()),
  chatText: vi.fn(),
  chatJson: vi.fn(),
}));

const note = (id: string, text: string): MemoryNote => ({ id, text, source: 'manual', at: 1 });

describe('learnStyleNote', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.mocked(chatText).mockReset();
    vi.mocked(chatJson).mockReset();
  });

  it('edited draft learns one style note', async () => {
    vi.mocked(chatText).mockResolvedValue('  Avoid the word "leveraged".  ');
    const learned = await learnStyleNote(DEFAULT_SETTINGS, 'I leveraged Kafka.', 'I used Kafka.');
    expect(learned).toBe('Avoid the word "leveraged".');
    expect(chatText).toHaveBeenCalledTimes(1);
    expect(vi.mocked(chatText).mock.calls[0]?.[1]).toBe('answers');
  });

  it('NONE learns nothing', async () => {
    vi.mocked(chatText).mockResolvedValue('NONE');
    expect(await learnStyleNote(DEFAULT_SETTINGS, 'I leveraged Kafka.', 'I used Kafka at Acme.')).toBeNull();
  });

  it('a whitespace-only edit makes no call', async () => {
    expect(await learnStyleNote(DEFAULT_SETTINGS, 'Hello  there.', 'hello there.\n')).toBeNull();
    expect(chatText).not.toHaveBeenCalled();
  });
});

describe('learnStyleNote replies that are refused', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.mocked(chatText).mockReset();
  });

  it('a style note with a number in neither the draft nor the edit is not learned', async () => {
    vi.mocked(chatText).mockResolvedValue('Mention leading 12 engineers.');
    expect(await learnStyleNote(DEFAULT_SETTINGS, 'I led a team.', 'I led the team.')).toBeNull();
  });

  it('a style note whose number is in the edit is learned', async () => {
    vi.mocked(chatText).mockResolvedValue('Name the team size.');
    expect(await learnStyleNote(DEFAULT_SETTINGS, 'I led a team.', 'I led a team of 4.')).toBe('Name the team size.');
  });

  it('a reply over 160 characters is not learned', async () => {
    vi.mocked(chatText).mockResolvedValue('x'.repeat(161));
    expect(await learnStyleNote(DEFAULT_SETTINGS, 'one', 'two')).toBeNull();
  });

  it('a multi-line reply is not learned', async () => {
    vi.mocked(chatText).mockResolvedValue('First line.\nSecond line.');
    expect(await learnStyleNote(DEFAULT_SETTINGS, 'one', 'two')).toBeNull();
  });
});

describe('mergeNotes', () => {
  const old = [note('a', 'Prefers short answers'), note('b', 'Likes short answers'), note('c', 'Shipped 3 services')];

  beforeEach(() => vi.mocked(chatJson).mockReset());

  it('merge keeps the old list when the reply is longer', async () => {
    vi.mocked(chatJson).mockResolvedValue({ notes: ['a', 'b', 'c', 'd'] });
    expect(await mergeNotes(DEFAULT_SETTINGS, old)).toBeNull();
  });

  it('merge that adds a number is rejected', async () => {
    vi.mocked(chatJson).mockResolvedValue({ notes: ['Prefers short answers', 'Shipped 4 services'] });
    expect(await mergeNotes(DEFAULT_SETTINGS, old)).toBeNull();
  });

  it('a shorter list with known numbers is accepted', async () => {
    vi.mocked(chatJson).mockResolvedValue({ notes: ['Prefers short answers', 'Shipped 3 services'] });
    expect(await mergeNotes(DEFAULT_SETTINGS, old)).toEqual(['Prefers short answers', 'Shipped 3 services']);
  });

  it('a note over 200 characters is rejected', async () => {
    vi.mocked(chatJson).mockResolvedValue({ notes: ['x'.repeat(201), 'y'] });
    expect(await mergeNotes(DEFAULT_SETTINGS, old)).toBeNull();
  });

  it('a malformed reply keeps the old list', async () => {
    vi.mocked(chatJson).mockResolvedValue('nope');
    expect(await mergeNotes(DEFAULT_SETTINGS, old)).toBeNull();
  });
});
