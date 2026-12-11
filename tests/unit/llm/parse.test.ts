import { describe, expect, it } from 'vitest';
import { LlmParseError, parseJsonLoose } from '../../../src/lib/llm/parse';

describe('parseJsonLoose', () => {
  it('parses a plain object', () => {
    expect(parseJsonLoose('{"a":1}')).toEqual({ a: 1 });
  });

  it('parses a fenced json block', () => {
    expect(parseJsonLoose('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it('parses JSON surrounded by prose', () => {
    expect(parseJsonLoose('Sure! Here you go: {"a":[1,2]} Hope that helps.')).toEqual({ a: [1, 2] });
  });

  it('parses a top-level array', () => {
    expect(parseJsonLoose('result: [1,2,3]')).toEqual([1, 2, 3]);
  });

  it('ignores braces inside strings', () => {
    expect(parseJsonLoose('x {"a":"}"} y')).toEqual({ a: '}' });
  });

  it('throws LlmParseError when there is no JSON', () => {
    expect(() => parseJsonLoose('no json here')).toThrow(LlmParseError);
  });
});
