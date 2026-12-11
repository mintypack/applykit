import { keepAlive } from '../keepAlive';
import { chatJson, chatText, type ChatMessage } from '../llm/client';
import { withMemory } from '../llm/memoryPrompt';
import { getMemory, MAX_NOTE_LENGTH } from '../storage/memory';
import type { MemoryNote, Settings } from '../types';
import { unverifiedNumbers } from './draft';

const MAX_STYLE_LENGTH = 160;

const STYLE_SYSTEM = [
  'You compare an answer drafted for a job application with the version its owner edited it into.',
  `If the edit shows a lasting preference about wording or style, reply with one sentence of at most ${MAX_STYLE_LENGTH} characters that states the preference.`,
  'Do not mention the specific question, employer, or job. Do not state any new fact about the owner.',
  'If the edit is only about this one answer, reply with exactly NONE.',
].join('\n');

const MERGE_SYSTEM = [
  'You tidy a list of notes about the owner of a job application.',
  'Combine notes that repeat or overlap, and drop notes that say nothing the others do not.',
  `Keep every distinct fact and preference. Add nothing new, including numbers. Each note is at most ${MAX_NOTE_LENGTH} characters.`,
  'Reply with JSON only: {"notes": ["...", "..."]}',
].join('\n');

function normalised(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

// Asks the model what the owner's edit says about their style; null when nothing lasting shows
export async function learnStyleNote(settings: Settings, draft: string, edited: string): Promise<string | null> {
  if (normalised(draft) === normalised(edited)) return null;
  const { notes } = await getMemory();
  const messages: ChatMessage[] = withMemory(
    [
      { role: 'system', content: STYLE_SYSTEM },
      { role: 'user', content: `Draft:\n${draft}\n\nEdited:\n${edited}` },
    ],
    notes,
  );
  const reply = (await keepAlive(chatText(settings, 'answers', messages))).trim();
  if (reply === '' || /^none\.?$/i.test(reply) || reply.includes('\n') || reply.length > MAX_STYLE_LENGTH) return null;
  return reply;
}

function replyTexts(reply: unknown): string[] | null {
  if (typeof reply !== 'object' || reply === null || !('notes' in reply) || !Array.isArray(reply.notes)) return null;
  const texts: string[] = [];
  for (const item of reply.notes as unknown[]) {
    if (typeof item !== 'string') return null;
    texts.push(item.trim());
  }
  return texts;
}

// Asks the model to merge overlapping notes; the old list comes back unless the reply is a shorter, safe list
export async function mergeNotes(settings: Settings, notes: MemoryNote[]): Promise<MemoryNote[]> {
  const messages: ChatMessage[] = [
    { role: 'system', content: MERGE_SYSTEM },
    { role: 'user', content: notes.map((n) => `- ${n.text}`).join('\n') },
  ];
  let texts: string[] | null;
  try {
    texts = replyTexts(await keepAlive(chatJson(settings, 'answers', messages)));
  } catch (error) {
    console.warn('Applykit: merging notes failed', error);
    return notes;
  }
  if (texts === null || texts.length === 0 || texts.length >= notes.length) return notes;
  if (texts.some((t) => t === '' || t.length > MAX_NOTE_LENGTH)) return notes;
  if (unverifiedNumbers(texts.join('\n'), notes.map((n) => n.text)).length > 0) return notes;
  const at = Date.now();
  return texts.map((text) => ({ id: crypto.randomUUID(), text, source: 'merge', at }));
}
