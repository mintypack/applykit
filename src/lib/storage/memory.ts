import { browser } from 'wxt/browser';
import type { Memory, MemoryNote, RememberedEntry, SavedAnswer } from '../types';

const MEMORY_KEY = 'memory';
export const REMEMBERED_KEY = 'remembered';
export const MAX_NOTES = 300;
export const MAX_ANSWERS = 300;
export const MAX_NOTE_LENGTH = 200;
const MAX_REMEMBERED = 20;

export const MEMORY_FULL = 'Memory is full. Delete a note first.';

// Writes run only in the background, so this queue covers every writer; the panel reads and sends messages.
// Writes run one after another so each read-modify-write sees the previous write
let queue: Promise<unknown> = Promise.resolve();

function serialised<T>(run: () => Promise<T>): Promise<T> {
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

export async function getMemory(): Promise<Memory> {
  const stored = (await browser.storage.local.get(MEMORY_KEY))[MEMORY_KEY] as Partial<Memory> | undefined;
  return { notes: stored?.notes ?? [], answers: stored?.answers ?? [] };
}

async function saveMemory(memory: Memory): Promise<void> {
  await browser.storage.local.set({ [MEMORY_KEY]: memory });
}

export async function getRemembered(): Promise<RememberedEntry[]> {
  return ((await browser.storage.session.get(REMEMBERED_KEY))[REMEMBERED_KEY] as RememberedEntry[] | undefined) ?? [];
}

export function checkLength(text: string): void {
  if (text.length > MAX_NOTE_LENGTH) throw new Error(`A note can be at most ${MAX_NOTE_LENGTH} characters`);
}

// A time later than every stored note, so a note added right after a merge is never mistaken for one the merge made
function newNoteTime(notes: MemoryNote[]): number {
  return Math.max(Date.now(), ...notes.map((n) => n.at + 1));
}

export function addNote(text: string, source: MemoryNote['source']): Promise<MemoryNote> {
  return serialised(async () => {
    checkLength(text);
    const memory = await getMemory();
    if (memory.notes.length >= MAX_NOTES) throw new Error(MEMORY_FULL);
    const note: MemoryNote = { id: crypto.randomUUID(), text, source, at: newNoteTime(memory.notes) };
    await saveMemory({ ...memory, notes: [...memory.notes, note] });
    return note;
  });
}

// Adds a note and its remembered entry in one write job, both stamped with the note's time
export function learnNote(text: string, source: MemoryNote['source']): Promise<RememberedEntry> {
  return serialised(async () => {
    checkLength(text);
    const memory = await getMemory();
    if (memory.notes.length >= MAX_NOTES) throw new Error(MEMORY_FULL);
    const note: MemoryNote = { id: crypto.randomUUID(), text, source, at: newNoteTime(memory.notes) };
    await saveMemory({ ...memory, notes: [...memory.notes, note] });
    const entry: RememberedEntry = { text: `Remembered: ${text}`, undo: { kind: 'note', id: note.id }, undoId: crypto.randomUUID(), at: note.at };
    await appendRemembered(entry);
    return entry;
  });
}

// Replaces the style notes with merged ones and records the merge in one write job; manual notes stay as they are.
// Merged notes and the entry share one time, later than every stored note, so undo tells later notes apart.
// Rejects when the notes changed since the merge was asked for.
export function applyMerge(texts: string[], basedOn: MemoryNote[]): Promise<RememberedEntry> {
  return serialised(async () => {
    const memory = await getMemory();
    const unchanged = memory.notes.length === basedOn.length && memory.notes.every((n, i) => n.id === basedOn[i]?.id && n.text === basedOn[i]?.text);
    if (!unchanged) throw new Error('Memory changed while it was being tidied');
    const at = newNoteTime(memory.notes);
    const manual = memory.notes.filter((n) => n.source === 'manual');
    const merged = texts.map((text): MemoryNote => ({ id: crypto.randomUUID(), text, source: 'style', at }));
    await saveMemory({ ...memory, notes: [...manual, ...merged] });
    const entry: RememberedEntry = {
      text: `Memory tidied: ${memory.notes.length - manual.length} style notes merged`,
      undo: { kind: 'merge', previousNotes: memory.notes },
      undoId: crypto.randomUUID(),
      at,
    };
    await appendRemembered(entry);
    return entry;
  });
}

export function updateNote(id: string, text: string): Promise<void> {
  return serialised(async () => {
    checkLength(text);
    const memory = await getMemory();
    await saveMemory({ ...memory, notes: memory.notes.map((n) => (n.id === id ? { ...n, text } : n)) });
  });
}

export function deleteNote(id: string): Promise<void> {
  return serialised(async () => {
    const memory = await getMemory();
    await saveMemory({ ...memory, notes: memory.notes.filter((n) => n.id !== id) });
  });
}

// A time after the given one, so a later write to an answer never ties with the write before it
function after(at: number | undefined): number {
  return Math.max(Date.now(), (at ?? 0) + 1);
}

// Replaces the answer with the same key, or adds it; returns the replaced answer or null, and the stored one
async function writeAnswer(answer: Omit<SavedAnswer, 'id' | 'at'>): Promise<{ previous: SavedAnswer | null; saved: SavedAnswer }> {
  const memory = await getMemory();
  const previous = memory.answers.find((a) => a.key === answer.key) ?? null;
  const saved: SavedAnswer = { ...answer, id: previous?.id ?? crypto.randomUUID(), at: after(previous?.at) };
  const others = memory.answers.filter((a) => a.key !== answer.key);
  const answers = [...others, saved].slice(-MAX_ANSWERS);
  await saveMemory({ ...memory, answers });
  return { previous, saved };
}

async function appendRemembered(full: RememberedEntry): Promise<void> {
  const list = [...(await getRemembered()), full].slice(-MAX_REMEMBERED);
  await browser.storage.session.set({ [REMEMBERED_KEY]: list });
}

// Saves a learned answer and its remembered entry in one write job, both stamped with the answer's time
export function learnAnswer(answer: Omit<SavedAnswer, 'id' | 'at'>, text: string): Promise<RememberedEntry> {
  return serialised(async () => {
    const { previous, saved } = await writeAnswer(answer);
    const entry: RememberedEntry = { text, undo: { kind: 'answer', key: answer.key, previous }, undoId: crypto.randomUUID(), at: saved.at };
    await appendRemembered(entry);
    return entry;
  });
}

// Changes the text of an existing answer in place and stamps it as edited now
export function updateAnswer(id: string, text: string): Promise<void> {
  return serialised(async () => {
    const memory = await getMemory();
    const answers = memory.answers.map((a) => (a.id === id ? { ...a, answer: text, at: after(a.at) } : a));
    await saveMemory({ ...memory, answers });
  });
}

export function deleteAnswer(id: string): Promise<void> {
  return serialised(async () => {
    const memory = await getMemory();
    await saveMemory({ ...memory, answers: memory.answers.filter((a) => a.id !== id) });
  });
}

// Replaces all notes and answers
export function setMemory(memory: Memory): Promise<void> {
  return serialised(() => saveMemory(memory));
}

// Records a note or merge change; a saved answer gets its entry from learnAnswer, in the same write
export function pushRemembered(entry: {
  text: string;
  undo: Exclude<RememberedEntry['undo'], { kind: 'answer' }>;
}): Promise<RememberedEntry> {
  return serialised(async () => {
    const full: RememberedEntry = { ...entry, undoId: crypto.randomUUID(), at: Date.now() };
    await appendRemembered(full);
    return full;
  });
}

// Reverses one remembered entry and removes it from the list; an unknown id does nothing
export function undoRemembered(undoId: string): Promise<void> {
  return serialised(async () => {
    const list = await getRemembered();
    const entry = list.find((e) => e.undoId === undoId);
    if (!entry) return;
    const memory = await getMemory();
    const { undo } = entry;
    if (undo.kind === 'answer') {
      // An answer changed after this entry was made is left alone
      const current = memory.answers.find((a) => a.key === undo.key);
      if (!current || current.at <= entry.at) {
        const others = memory.answers.filter((a) => a.key !== undo.key);
        await saveMemory({ ...memory, answers: undo.previous ? [...others, undo.previous] : others });
      }
    } else if (undo.kind === 'note') {
      await saveMemory({ ...memory, notes: memory.notes.filter((n) => n.id !== undo.id) });
    } else {
      const later = memory.notes.filter((n) => n.at > entry.at);
      await saveMemory({ ...memory, notes: [...undo.previousNotes, ...later] });
    }
    await browser.storage.session.set({ [REMEMBERED_KEY]: list.filter((e) => e.undoId !== undoId) });
  });
}

// Removes one remembered entry and keeps what it saved
export function dismissRemembered(undoId: string): Promise<void> {
  return serialised(async () => {
    const list = await getRemembered();
    await browser.storage.session.set({ [REMEMBERED_KEY]: list.filter((e) => e.undoId !== undoId) });
  });
}
