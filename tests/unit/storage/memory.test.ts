import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  addNote,
  applyMerge,
  deleteAnswer,
  deleteNote,
  getMemory,
  learnAnswer,
  learnNote,
  undoRemembered,
  updateAnswer,
  updateNote,
} from '../../../src/lib/storage/memory';
import type { MemoryNote, SavedAnswer } from '../../../src/lib/types';

const answer = (key: string, text = 'a') => ({ question: `Q ${key}`, section: '', key, answer: text });
const learn = (key: string, text = 'a') => learnAnswer(answer(key, text), `Remembered: Q ${key}: ${text}`);

describe('memory storage', () => {
  beforeEach(() => fakeBrowser.reset());

  it('answers cap drops the oldest', async () => {
    const answers: SavedAnswer[] = Array.from({ length: 300 }, (_, i) => ({ ...answer(`k${i}`), id: `id${i}`, at: i }));
    await fakeBrowser.storage.local.set({ memory: { notes: [], answers } });
    await learn('new');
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
    await expect(addNote('one more', 'manual')).rejects.toThrow('Memory is full. Delete a note first.');
  });

  it('keeps concurrent writes', async () => {
    await Promise.all([addNote('a', 'manual'), addNote('b', 'manual'), learn('k')]);
    const memory = await getMemory();
    expect(memory.notes).toHaveLength(2);
    expect(memory.answers).toHaveLength(1);
  });

  it('learnAnswer replaces by key and records the replaced answer', async () => {
    const first = await learn('k', 'one');
    expect(first.undo).toEqual({ kind: 'answer', key: 'k', previous: null });
    const second = await learn('k', 'two');
    expect(second.undo).toEqual({ kind: 'answer', key: 'k', previous: expect.objectContaining({ answer: 'one' }) });
    expect((await getMemory()).answers.map((a) => a.answer)).toEqual(['two']);
  });

  it('learnNote saves the note and its entry with one timestamp', async () => {
    const entry = await learnNote('Prefers short answers', 'style');
    const note = (await getMemory()).notes[0] as MemoryNote;
    expect(entry).toEqual({ text: 'Remembered: Prefers short answers', undo: { kind: 'note', id: note.id }, undoId: expect.any(String), at: note.at });
  });

  it('keeps the newest 20 remembered entries', async () => {
    const first = await learnNote('first', 'style');
    for (let i = 0; i < 20; i++) await learnNote(`n${i}`, 'style');
    const list = (await fakeBrowser.storage.session.get('remembered')).remembered as { undoId: string }[];
    expect(list).toHaveLength(20);
    expect(list.some((e) => e.undoId === first.undoId)).toBe(false);
  });

  it('undo of an answer restores only that answer', async () => {
    await learn('a', 'a1');
    await learn('b', 'b1');
    const entryA = await learn('a', 'a2');
    await learn('b', 'b2');
    await undoRemembered(entryA.undoId);
    const answers = (await getMemory()).answers;
    expect(answers.find((a) => a.key === 'a')?.answer).toBe('a1');
    expect(answers.find((a) => a.key === 'b')?.answer).toBe('b2');
  });

  it('undo of a first answer deletes it, of a note deletes the note, of a merge restores notes', async () => {
    const first = await learn('a');
    await undoRemembered(first.undoId);
    expect((await getMemory()).answers).toHaveLength(0);

    const added = await learnNote('keep', 'style');
    await undoRemembered(added.undoId);
    expect((await getMemory()).notes).toHaveLength(0);

    const old = [await addNote('old', 'style'), await addNote('older', 'style')];
    const merge = await applyMerge(['merged'], old);
    await undoRemembered(merge.undoId);
    expect((await getMemory()).notes).toEqual(old);
  });

  it('undo of an unknown id does nothing', async () => {
    await addNote('keep', 'manual');
    await undoRemembered('missing');
    expect((await getMemory()).notes).toHaveLength(1);
  });

  it('an entry undoes once and leaves the list', async () => {
    const entry = await learnNote('keep', 'style');
    await undoRemembered(entry.undoId);
    await addNote('later', 'manual');
    await undoRemembered(entry.undoId);
    expect((await getMemory()).notes.map((n) => n.text)).toEqual(['later']);
    const list = (await fakeBrowser.storage.session.get('remembered')).remembered as unknown[];
    expect(list).toHaveLength(0);
  });

  it('learnAnswer saves the answer and its entry with one timestamp', async () => {
    await fakeBrowser.storage.local.set({ memory: { notes: [], answers: [{ ...answer('a', 'old'), id: 'a1', at: 1 }] } });
    const entry = await learn('a', 'new');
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

  it('two learns of one key in one millisecond: undo of the first keeps the second, undo of the second restores the first', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      const first = await learn('a', 'a1');
      const second = await learn('a', 'a2');
      await undoRemembered(first.undoId);
      expect((await getMemory()).answers.map((a) => a.answer)).toEqual(['a2']);
      await undoRemembered(second.undoId);
      expect((await getMemory()).answers.map((a) => a.answer)).toEqual(['a1']);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('undo of an answer edited later leaves the edit', async () => {
    const entry = await learn('a', 'auto');
    await new Promise((resolve) => setTimeout(resolve, 5));
    const saved = (await getMemory()).answers[0] as SavedAnswer;
    await updateAnswer(saved.id, 'my edit');
    await undoRemembered(entry.undoId);
    expect((await getMemory()).answers.map((a) => a.answer)).toEqual(['my edit']);
    const list = (await fakeBrowser.storage.session.get('remembered')).remembered as unknown[];
    expect(list).toHaveLength(0);
  });

  it('note of exactly 200 characters is accepted and undo ids differ per entry', async () => {
    await expect(addNote('x'.repeat(200), 'manual')).resolves.toBeTruthy();
    const a = await learnNote('a', 'style');
    const b = await learnNote('b', 'style');
    expect(a.undoId).not.toBe(b.undoId);
  });

  it('update and delete helpers change only their own item', async () => {
    const n1 = await addNote('one', 'manual');
    await addNote('two', 'manual');
    await updateNote(n1.id, 'uno');
    await learn('k', 'v');
    const saved = (await getMemory()).answers[0] as SavedAnswer;
    await updateAnswer(saved.id, 'w');
    expect((await getMemory()).answers[0]?.answer).toBe('w');
    await deleteAnswer(saved.id);
    await deleteNote(n1.id);
    const memory = await getMemory();
    expect(memory.answers).toHaveLength(0);
    expect(memory.notes.map((n) => n.text)).toEqual(['two']);
  });

  it('applyMerge rejects when the notes changed since the merge was asked for', async () => {
    const first = await addNote('one', 'style');
    await addNote('two', 'style');
    const stale = [first];
    await expect(applyMerge(['merged'], stale)).rejects.toThrow('changed');
    expect((await getMemory()).notes).toHaveLength(2);
  });

  it('applyMerge replaces only the style notes and stamps the merged ones with the entry time', async () => {
    const fact = await addNote('fact', 'manual');
    const one = await addNote('one', 'style');
    const two = await addNote('two', 'style');
    const entry = await applyMerge(['merged'], [fact, one, two]);
    const notes = (await getMemory()).notes;
    expect(notes).toEqual([fact, { id: expect.any(String), text: 'merged', source: 'style', at: entry.at }]);
    expect(entry.text).toBe('Memory tidied: 2 style notes merged');
    expect(entry.undo).toEqual({ kind: 'merge', previousStyleNotes: [one, two] });
    await undoRemembered(entry.undoId);
    expect((await getMemory()).notes).toEqual([fact, one, two]);
  });

  it('a manual note edited after a merge keeps its edit when the merge is undone', async () => {
    const fact = await addNote('fact', 'manual');
    const one = await addNote('one', 'style');
    const entry = await applyMerge(['merged'], [fact, one]);
    await updateNote(fact.id, 'fact, edited');
    await undoRemembered(entry.undoId);
    expect((await getMemory()).notes.map((n) => n.text)).toEqual(['fact, edited', 'one']);
  });

  it('a manual note deleted after a merge stays deleted when the merge is undone', async () => {
    const fact = await addNote('fact', 'manual');
    const one = await addNote('one', 'style');
    const entry = await applyMerge(['merged'], [fact, one]);
    await deleteNote(fact.id);
    await undoRemembered(entry.undoId);
    expect((await getMemory()).notes.map((n) => n.text)).toEqual(['one']);
  });

  it('a style note added after a merge survives undoing the merge', async () => {
    const one = await addNote('one', 'style');
    const entry = await applyMerge(['merged'], [one]);
    await addNote('later style', 'style');
    await undoRemembered(entry.undoId);
    expect((await getMemory()).notes.map((n) => n.text)).toEqual(['one', 'later style']);
  });

  it('a manual note stamped later than now is kept once when a merge is undone', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      const notes: MemoryNote[] = [
        { id: 's1', text: 'one', source: 'style', at: 1 },
        { id: 's2', text: 'two', source: 'style', at: 2 },
        { id: 'm', text: 'fact', source: 'manual', at: 5000 },
      ];
      await fakeBrowser.storage.local.set({ memory: { notes, answers: [] } });
      const entry = await applyMerge(['merged'], notes);
      await undoRemembered(entry.undoId);
      expect((await getMemory()).notes).toEqual(notes);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('a note added after a merge survives undoing the merge', async () => {
    const old = await addNote('one', 'style');
    const entry = await applyMerge(['merged'], [old]);
    const added = await addNote('after', 'manual');
    expect(added.at).toBeGreaterThan(entry.at);
    await undoRemembered(entry.undoId);
    expect((await getMemory()).notes.map((n) => n.text)).toEqual(['one', 'after']);
  });
});
