export const MAX_POSTING_LENGTH = 8000;
export const MIN_POSTING_LENGTH = 1500;

const SKIPPED = 'form, nav, header, footer, aside, script, style, noscript';

export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

// Joins text node by node so neighbouring blocks do not run their words together
function textNodes(doc: Document, root: Element): string[] {
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const parts: string[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) parts.push(node.textContent ?? '');
  return parts;
}

// Reads the page's main text without forms and page chrome, for the model to ground its answers in
export function extractPostingText(doc: Document): { title: string; text: string } {
  const root = doc.querySelector('main, article, [role=main]') ?? doc.body;
  const copy = root.cloneNode(true) as Element;
  for (const skipped of copy.querySelectorAll(SKIPPED)) skipped.remove();
  const heading = collapseWhitespace(doc.querySelector('h1')?.textContent ?? '');
  return {
    title: heading || collapseWhitespace(doc.title),
    text: collapseWhitespace(textNodes(doc, copy).join(' ')).slice(0, MAX_POSTING_LENGTH),
  };
}

export function looksLikePosting(text: string): boolean {
  return text.length >= MIN_POSTING_LENGTH;
}
