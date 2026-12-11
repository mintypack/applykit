import { browser } from 'wxt/browser';
import type { Memory, MemoryNote, RememberedEntry, SavedAnswer } from '../types';

const MEMORY_KEY = 'memory';
const REMEMBERED_KEY = 'remembered';
export const MAX_NOTES = 300;
export const MAX_ANSWERS = 300;
export const MAX_NOTE_LENGTH = 200;
const MAX_REMEMBERED = 20;

export const MEMORY_FULL = 'Memory is full';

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

async function getRemembered(): Promise<RememberedEntry[]> {
  return ((await browser.storage.session.get(REMEMBERED_KEY))[REMEMBERED_KEY] as RememberedEntry[] | undefined) ?? [];
}

function checkLength(text: string): void {
  if (text.length > MAX_NOTE_LENGTH) throw new Error(`A note can be at most ${MAX_NOTE_LENGTH} characters`);
}

export function addNote(text: string, source: MemoryNote['source']): Promise<MemoryNote> {
  return serialised(async () => {
    checkLength(text);
    const memory = await getMemory();
    if (memory.notes.length >= MAX_NOTES) throw new Error(MEMORY_FULL);
    const note: MemoryNote = { id: crypto.randomUUID(), text, source, at: Date.now() };
    await saveMemory({ ...memory, notes: [...memory.notes, note] });
    return note;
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

// Replaces the answer with the same key and returns it, or adds a new one and returns null
export function upsertAnswer(answer: Omit<SavedAnswer, 'id' | 'at'>): Promise<SavedAnswer | null> {
  return serialised(async () => {
    const memory = await getMemory();
    const previous = memory.answers.find((a) => a.key === answer.key) ?? null;
    const saved: SavedAnswer = { ...answer, id: previous?.id ?? crypto.randomUUID(), at: Date.now() };
    const others = memory.answers.filter((a) => a.key !== answer.key);
    const answers = [...others, saved].slice(-MAX_ANSWERS);
    await saveMemory({ ...memory, answers });
    return previous;
  });
}

export function deleteAnswer(id: string): Promise<void> {
  return serialised(async () => {
    const memory = await getMemory();
    await saveMemory({ ...memory, answers: memory.answers.filter((a) => a.id !== id) });
  });
}

export function pushRemembered(entry: Omit<RememberedEntry, 'undoId' | 'at'>): Promise<RememberedEntry> {
  return serialised(async () => {
    const full: RememberedEntry = { ...entry, undoId: crypto.randomUUID(), at: Date.now() };
    const list = [...(await getRemembered()), full].slice(-MAX_REMEMBERED);
    await browser.storage.session.set({ [REMEMBERED_KEY]: list });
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
      const others = memory.answers.filter((a) => a.key !== undo.key);
      await saveMemory({ ...memory, answers: undo.previous ? [...others, undo.previous] : others });
    } else if (undo.kind === 'note') {
      await saveMemory({ ...memory, notes: memory.notes.filter((n) => n.id !== undo.id) });
    } else {
      await saveMemory({ ...memory, notes: undo.previousNotes });
    }
    await browser.storage.session.set({ [REMEMBERED_KEY]: list.filter((e) => e.undoId !== undoId) });
  });
}
