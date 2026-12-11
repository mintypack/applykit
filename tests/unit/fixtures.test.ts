import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const formsDir = resolve(process.cwd(), 'tests/fixtures/forms');
const privatePath = resolve(process.cwd(), '.private-strings');
const MISSING_MESSAGE =
  'Create .private-strings at the repo root, one private string per line (name, email, phone, street, city, employers, tenant, resume file name). It is gitignored.';

const fixtures = readdirSync(formsDir)
  .filter((name) => name.endsWith('.html'))
  .map((name) => ({ name, html: readFileSync(resolve(formsDir, name), 'utf8') }));
const workday = fixtures.filter((f) => f.name.startsWith('workday-'));

// Text a person could read: text nodes plus label-like attribute values, never ids
function readableText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const parts = [doc.body.textContent ?? ''];
  for (const el of doc.querySelectorAll('*')) {
    for (const name of ['aria-label', 'placeholder', 'title']) {
      const value = el.getAttribute(name);
      if (value) parts.push(value);
    }
  }
  return parts.join('\n');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

describe('form fixtures', () => {
  it('has all 14 Workday captures and their notes', () => {
    expect(workday.map((f) => f.name).sort()).toEqual([
      'workday-degree-open.html',
      'workday-disclosures.html',
      'workday-experience-rows.html',
      'workday-experience.html',
      'workday-gender-open.html',
      'workday-info.html',
      'workday-phonecode-pill.html',
      'workday-questions-1.html',
      'workday-questions-2.html',
      'workday-school-search.html',
      'workday-source-open.html',
      'workday-state-open.html',
      'workday-websites.html',
      'workday-yesno-open.html',
    ]);
    expect(existsSync(resolve(formsDir, 'workday-notes.md'))).toBe(true);
  });

  it.each(fixtures)('$name holds no script', ({ html }) => {
    expect(html).not.toMatch(/<script/i);
  });

  it.each(workday)('$name holds no email but the placeholder', ({ html }) => {
    const emails = html.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [];
    expect(emails.filter((e) => e !== 'applicant@example.com')).toEqual([]);
  });

  it.each(workday)('$name holds no phone-like number, profile link, or chosen answer', ({ html }) => {
    const readable = readableText(html).replace(/[\s()\-[\]]/g, '');
    expect(readable).not.toMatch(/\d{10,}/);
    expect(html).not.toMatch(/linkedin\.com\/in\//i);
    expect(html).not.toMatch(/github\.com\/[A-Za-z0-9-]/i);
    expect(html).not.toContain('aria-selected="true"');
    expect(html).not.toContain('aria-activedescendant');
    expect(html).not.toMatch(/<input[^>]*\svalue="[^"]+"/i);
  });

  it.each(workday)('$name names no tenant in its source comment or requisition', ({ html }) => {
    const comment = html.match(/<!--\s*source:([^>]*)-->/)?.[1] ?? '';
    expect(comment).not.toMatch(/[/?#]|myworkday/i);
    const requisitions = html.match(/\bR\d{4,}\b/g) ?? [];
    expect(requisitions.filter((r) => r !== 'R0000')).toEqual([]);
  });

  it('contains none of the owner\'s private strings', () => {
    if (!existsSync(privatePath)) throw new Error(MISSING_MESSAGE);
    const strings = readFileSync(privatePath, 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const hits: string[] = [];
    for (const { name, html } of fixtures) {
      for (const s of strings) {
        const pattern = s.length < 5 ? new RegExp(`\\b${escapeRegExp(s)}\\b`, 'i') : new RegExp(escapeRegExp(s), 'i');
        if (pattern.test(html)) hits.push(`${name}: line ${strings.indexOf(s) + 1}`);
      }
    }
    // Report line numbers, never the strings themselves
    expect(hits).toEqual([]);
  });
});
