import { describe, expect, it } from 'vitest';
import { extractPostingText, MAX_POSTING_LENGTH } from '../../../src/lib/page/posting';

function pageOf(html: string, title = 'Careers'): Document {
  const doc = document.implementation.createHTMLDocument(title);
  doc.title = title;
  doc.body.innerHTML = html;
  return doc;
}

describe('extractPostingText', () => {
  it('takes the main text and skips the form', () => {
    const doc = pageOf(
      '<nav>Home Jobs</nav><main><h1>Backend Engineer</h1><p>Build   services\n and APIs.</p><form><label>Name</label><input></form><footer>Legal</footer></main><aside>Related</aside>',
    );
    expect(extractPostingText(doc)).toEqual({ title: 'Backend Engineer', text: 'Backend Engineer Build services and APIs.' });
  });

  it('caps at 8000 characters', () => {
    const doc = pageOf(`<main><p>${'word '.repeat(5000)}</p></main>`);
    expect(extractPostingText(doc).text).toHaveLength(MAX_POSTING_LENGTH);
    expect(MAX_POSTING_LENGTH).toBe(8000);
  });

  it('a page with the description above its form is captured', () => {
    const doc = pageOf(`<div><p>${'Responsibilities include design. '.repeat(60)}</p><form><input></form></div>`, 'Acme Careers');
    const { title, text } = extractPostingText(doc);
    expect(title).toBe('Acme Careers');
    expect(text.length).toBeGreaterThanOrEqual(1500);
    expect(text).not.toContain('Name');
  });
});
