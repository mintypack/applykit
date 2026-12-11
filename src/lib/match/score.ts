import type { Keyword, Keywords, MatchScore } from '../types';

const HIGH_WEIGHT = 2;
const STRONG_FROM = 50;
const EXCELLENT_FROM = 75;

export function tierOf(score: number): MatchScore['tier'] {
  if (score >= EXCELLENT_FROM) return 'Excellent';
  if (score >= STRONG_FROM) return 'Strong';
  return 'Needs work';
}

// NFKC turns PDF ligatures such as the fl in Airflow into plain letters
function normalize(text: string): string {
  return text.normalize('NFKC');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
}

// A whole-word pattern for a term; a run of whitespace inside it matches any run, so a wrapped line still counts
function termPattern(term: string): RegExp {
  const body = normalize(term)
    .trim()
    .split(/\s+/)
    .map(escapeRegExp)
    .join('\\s+');
  return new RegExp(`(?<![A-Za-z0-9])${body}(?![A-Za-z0-9+#])`, 'i');
}

function appears(keyword: Keyword, text: string): boolean {
  return [keyword.term, ...keyword.variants].some((spelling) => spelling.trim() !== '' && termPattern(spelling).test(text));
}

// Weighted share of keywords found in the text; null when there is nothing to score
export function matchScore(keywords: Keywords, text: string): MatchScore | null {
  if (text.trim() === '' || keywords.high.length + keywords.low.length === 0) return null;
  const haystack = normalize(text);
  const matched: string[] = [];
  const missing: string[] = [];
  let earned = 0;
  let possible = 0;
  for (const [list, weight] of [
    [keywords.high, HIGH_WEIGHT],
    [keywords.low, 1],
  ] as const) {
    for (const keyword of list) {
      possible += weight;
      if (appears(keyword, haystack)) {
        earned += weight;
        matched.push(keyword.term);
      } else {
        missing.push(keyword.term);
      }
    }
  }
  const score = Math.round((earned / possible) * 100);
  return { score, tier: tierOf(score), matched, missing };
}
