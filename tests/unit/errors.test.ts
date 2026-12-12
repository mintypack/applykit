import { describe, expect, it } from 'vitest';
import { messageOf } from '../../src/lib/errors';

describe('messageOf', () => {
  it('reads an Error message', () => {
    expect(messageOf(new Error('Disk full'))).toBe('Disk full');
  });

  it('turns anything else into text', () => {
    expect(messageOf('plain')).toBe('plain');
    expect(messageOf(404)).toBe('404');
  });
});
