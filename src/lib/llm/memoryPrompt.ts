import type { MemoryNote } from '../types';
import type { ChatMessage } from './client';

// Appends the owner's notes to the system message; with no notes the messages are returned unchanged
export function withMemory(messages: ChatMessage[], notes: MemoryNote[]): ChatMessage[] {
  if (notes.length === 0) return messages;
  const block = `Things to remember about the owner:\n${notes.map((n) => `- ${n.text}`).join('\n')}`;
  return messages.map((m, i) => (i === 0 && m.role === 'system' ? { ...m, content: `${m.content}\n\n${block}` } : m));
}
