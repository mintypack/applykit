import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  addNote,
  deleteAnswer,
  deleteNote,
  getMemory,
  learnAnswer,
  pushRemembered,
  undoRemembered,
  updateAnswer,
  updateNote,
  upsertAnswer,
} from '../../../src/lib/storage/memory';
import type { MemoryNote, SavedAnswer } from '../../../src/lib/types';

const answer = (key: string, text = 'a') => ({ question: `Q ${key}`, section: '', key, answer: text });

describe('memory storage', () => {
  beforeEach(() => fakeBrowser.reset());

  it('answers cap drops the oldest', async () => {
    const answers: SavedAnswer[] = Array.from({ length: 300 }, (_, i) => ({ ...answer(`k${i}`), id: `id${i}`, at: i }));
    await fakeBrowser.storage.local.set({ memory: { notes: [], answers } });
    await upsertAnswer(answer('new'));
    const stored = (await getMemory()).answers;
    expect(stored).toHaveLength(300);
    expect(stored.some((a) => a.key === 'k0')).toBe(false);
    expect(stored.at(-1)?.key).toBe('new');
  });

  it('note over 200 characters is rejected', async () => {
    await expect(addNote('x'.repeat(201), 'manual')).rejects.toThrow('200');
    expect((await getMemory()).notes).toHaveLength(0);
  });

  it('addNote at the cap says Memory is full', async () => {
    const notes: MemoryNote[] = Array.from({ length: 300 }, (_, i) => ({ id: `n${i}`, text: 't', source: 'manual', at: i }));
    await fakeBrowser.storage.local.set({ memory: { notes, answers: [] } });
    await expect(addNote('one more', 'manual')).rejects.toThrow('Memory is full');
  });

  it('keeps concurrent writes', async () => {
    await Promise.all([addNote('a', 'manual'), addNote('b', 'manual'), upsertAnswer(answer('k'))]);
    const memory = await getMemory();
    expect(memory.notes).toHaveLength(2);
    expect(memory.answers).toHaveLength(1);
  });

  it('upsertAnswer returns the replaced answer', async () => {
    expect(await upsertAnswer(answer('k', 'one'))).toBeNull();
    const previous = await upsertAnswer(answer('k', 'two'));
    expect(previous?.answer).toBe('one');
    expect((await getMemory()).answers.map((a) => a.answer)).toEqual(['two']);
  });

  it('pushRemembered assigns undoId and at', async () => {
    const entry = await pushRemembered({ text: 'Saved', undo: { kind: 'note', id: 'n' } });
    expect(entry.undoId).toBeTruthy();
    expect(entry.at).toBeGreaterThan(0);
  });

  it('keeps the newest 20 remembered entries', async () => {
    const first = await pushRemembered({ text: 'first', undo: { kind: 'note', id: 'x' } });
    for (let i = 0; i < 20; i++) await pushRemembered({ text: `n${i}`, undo: { kind: 'note', id: 'x' } });
    const list = (await fakeBrowser.storage.session.get('remembered')).remembered as { undoId: string }[];
    expect(list).toHaveLength(20);
    expect(list.some((e) => e.undoId === first.undoId)).toBe(false);
  });

  it('undo of an answer restores only that answer', async () => {
    await upsertAnswer(answer('a', 'a1'));
    await upsertAnswer(answer('b', 'b1'));
    const previousA = await upsertAnswer(answer('a', 'a2'));
    const entryA = await pushRemembered({ text: 'a', undo: { kind: 'answer', key: 'a', previous: previousA } });
    const previousB = await upsertAnswer(answer('b', 'b2'));
    await pushRemembered({ text: 'b', undo: { kind: 'answer', key: 'b', previous: previousB } });
    await undoRemembered(entryA.undoId);
    const answers = (await getMemory()).answers;
    expect(answers.find((a) => a.key === 'a')?.answer).toBe('a1');
    expect(answers.find((a) => a.key === 'b')?.answer).toBe('b2');
  });

  it('undo of a first answer deletes it, of a note deletes the note, of a merge restores notes', async () => {
    await upsertAnswer(answer('a'));
    const first = await pushRemembered({ text: 'a', undo: { kind: 'answer', key: 'a', previous: null } });
    await undoRemembered(first.undoId);
    expect((await getMemory()).answers).toHaveLength(0);

    const note = await addNote('keep', 'manual');
    const added = await pushRemembered({ text: 'n', undo: { kind: 'note', id: note.id } });
    await undoRemembered(added.undoId);
    expect((await getMemory()).notes).toHaveLength(0);

    const old: MemoryNote = { id: 'o', text: 'old', source: 'style', at: 1 };
    const merge = await pushRemembered({ text: 'm', undo: { kind: 'merge', previousNotes: [old] } });
    await undoRemembered(merge.undoId);
    expect((await getMemory()).notes).toEqual([old]);
  });

  it('undo of an unknown id does nothing', async () => {
    await addNote('keep', 'manual');
    await undoRemembered('missing');
    expect((await getMemory()).notes).toHaveLength(1);
  });

  it('an entry undoes once and leaves the list', async () => {
    const note = await addNote('keep', 'manual');
    const entry = await pushRemembered({ text: 'n', undo: { kind: 'note', id: note.id } });
    await undoRemembered(entry.undoId);
    await addNote('later', 'manual');
    await undoRemembered(entry.undoId);
    expect((await getMemory()).notes.map((n) => n.text)).toEqual(['later']);
    const list = (await fakeBrowser.storage.session.get('remembered')).remembered as unknown[];
    expect(list).toHaveLength(0);
  });

  it('learnAnswer saves the answer and its entry with one timestamp', async () => {
    await upsertAnswer(answer('a', 'old'));
    const entry = await learnAnswer(answer('a', 'new'), 'Remembered: Q a: new');
    const saved = (await getMemory()).answers[0] as SavedAnswer;
    expect(saved.answer).toBe('new');
    expect(entry.at).toBe(saved.at);
    expect(entry.text).toBe('Remembered: Q a: new');
    expect(entry.undo).toEqual({ kind: 'answer', key: 'a', previous: expect.objectContaining({ answer: 'old' }) });
    const list = (await fakeBrowser.storage.session.get('remembered')).remembered as { undoId: string }[];
    expect(list.map((e) => e.undoId)).toEqual([entry.undoId]);
  });

  it('an edit in the same millisecond as a learn survives its undo', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      const entry = await learnAnswer(answer('a', 'learned'), 'Remembered: Q a: learned');
      const saved = (await getMemory()).answers[0] as SavedAnswer;
      await updateAnswer(saved.id, 'my edit');
      await undoRemembered(entry.undoId);
      expect((await getMemory()).answers.map((a) => a.answer)).toEqual(['my edit']);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('undo of an answer rewritten within one millisecond restores the one before', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      await upsertAnswer(answer('a', 'a1'));
      const previous = await upsertAnswer(answer('a', 'a2'));
      const entry = await pushRemembered({ text: 'a', undo: { kind: 'answer', key: 'a', previous } });
      await undoRemembered(entry.undoId);
      expect((await getMemory()).answers.map((a) => a.answer)).toEqual(['a1']);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('undo of an answer edited later leaves the edit', async () => {
    const previous = await upsertAnswer(answer('a', 'auto'));
    const entry = await pushRemembered({ text: 'a', undo: { kind: 'answer', key: 'a', previous } });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const saved = (await getMemory()).answers[0] as SavedAnswer;
    await updateAnswer(saved.id, 'my edit');
    await undoRemembered(entry.undoId);
    expect((await getMemory()).answers.map((a) => a.answer)).toEqual(['my edit']);
    const list = (await fakeBrowser.storage.session.get('remembered')).remembered as unknown[];
    expect(list).toHaveLength(0);
  });

  it('undo of a merge keeps notes added after it', async () => {
    const old: MemoryNote = { id: 'o', text: 'old', source: 'style', at: 1 };
    const merge = await pushRemembered({ text: 'm', undo: { kind: 'merge', previousNotes: [old] } });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await addNote('after', 'manual');
    await undoRemembered(merge.undoId);
    expect((await getMemory()).notes.map((n) => n.text)).toEqual(['old', 'after']);
  });

  it('note of exactly 200 characters is accepted and ids differ per push', async () => {
    await expect(addNote('x'.repeat(200), 'manual')).resolves.toBeTruthy();
    const a = await pushRemembered({ text: 'a', undo: { kind: 'note', id: 'x' } });
    const b = await pushRemembered({ text: 'b', undo: { kind: 'note', id: 'x' } });
    expect(a.undoId).not.toBe(b.undoId);
  });

  it('update and delete helpers change only their own item', async () => {
    const n1 = await addNote('one', 'manual');
    await addNote('two', 'manual');
    await updateNote(n1.id, 'uno');
    await upsertAnswer(answer('k', 'v'));
    const saved = (await getMemory()).answers[0] as SavedAnswer;
    await updateAnswer(saved.id, 'w');
    expect((await getMemory()).answers[0]?.answer).toBe('w');
    await deleteAnswer(saved.id);
    await deleteNote(n1.id);
    const memory = await getMemory();
    expect(memory.answers).toHaveLength(0);
    expect(memory.notes.map((n) => n.text)).toEqual(['two']);
  });
});
