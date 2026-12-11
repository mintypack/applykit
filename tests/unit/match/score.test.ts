import { describe, expect, it } from 'vitest';
import { matchScore, tierOf } from '../../../src/lib/match/score';
import type { Keywords } from '../../../src/lib/types';

function keywords(high: string[], low: string[] = [], variants: Record<string, string[]> = {}): Keywords {
  const make = (term: string) => ({ term, variants: variants[term] ?? [] });
  return { title: '', company: '', location: '', high: high.map(make), low: low.map(make) };
}

function matches(term: string, text: string): boolean {
  return matchScore(keywords([term]), text)?.matched.includes(term) ?? false;
}

describe('matchScore', () => {
  it('computes the weighted score and tier', () => {
    expect(matchScore(keywords(['Python', 'AWS'], ['Kafka']), 'I ship Python on AWS')).toEqual({
      score: 80,
      tier: 'Excellent',
      matched: ['Python', 'AWS'],
      missing: ['Kafka'],
    });
  });

  it('tiers at the edges', () => {
    expect(tierOf(49)).toBe('Needs work');
    expect(tierOf(50)).toBe('Strong');
    expect(tierOf(74)).toBe('Strong');
    expect(tierOf(75)).toBe('Excellent');
  });

  it('matches symbol keywords as whole words', () => {
    const text = 'C++, C#, CI/CD pipelines, .NET 8 and Node.js';
    for (const term of ['C++', 'C#', 'CI/CD', '.NET', 'Node.js']) expect(matches(term, text), term).toBe(true);
    expect(matches('Java', 'JavaScript at Google')).toBe(false);
    expect(matches('Go', 'JavaScript at Google')).toBe(false);
    expect(matches('C', 'C++ and C#')).toBe(false);
  });

  it('ligatures match', () => {
    expect(matches('Airflow', 'Built Airﬂow DAGs')).toBe(true);
  });

  it('a term split over a line break matches', () => {
    expect(matches('REST APIs', 'built REST\nAPIs')).toBe(true);
  });

  it('a variant counts as the term', () => {
    const result = matchScore(keywords(['JavaScript'], [], { JavaScript: ['JS'] }), 'JS and TypeScript');
    expect(result?.matched).toEqual(['JavaScript']);
  });

  it('is case-insensitive', () => {
    expect(matches('AWS', 'we run aws')).toBe(true);
  });

  it('no keywords or no text gives null', () => {
    expect(matchScore(keywords([]), 'text')).toBeNull();
    expect(matchScore(keywords(['AWS']), '  \n')).toBeNull();
  });
});
