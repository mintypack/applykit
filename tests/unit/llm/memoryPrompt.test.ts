import { describe, expect, it } from 'vitest';
import { withMemory } from '../../../src/lib/llm/memoryPrompt';

const messages = [
  { role: 'system' as const, content: 'Base' },
  { role: 'user' as const, content: 'Hi' },
];

describe('withMemory', () => {
  it('adds notes only when present', () => {
    expect(withMemory(messages, [])).toEqual(messages);
    const out = withMemory(messages, [{ id: '1', text: 'Prefers short answers', source: 'manual', at: 1 }]);
    expect(out[0]?.content).toContain('Things to remember about the owner');
    expect(out[0]?.content).toContain('- Prefers short answers');
    expect(out[0]?.content.startsWith('Base')).toBe(true);
    expect(out[1]).toEqual(messages[1]);
  });
});
