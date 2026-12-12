// Reads plain text from a resume PDF, falling back to its .tex source
import { detex } from '@/lib/profile/detex';
import { getResumePdf, setResumeText } from '@/lib/storage/resumes';
import type { Resume } from '@/lib/types';

let workerSet = false;

// Joins pdf.js text items with spaces, a newline after an end-of-line item, and rejoins words hyphenated across lines
export function joinTextItems(items: { str?: string; hasEOL?: boolean }[]): string {
  const joined = items.map((item) => (item.str ?? '') + (item.hasEOL ? '\n' : ' ')).join('');
  return joined
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/(\p{L})-\n(\p{L})/gu, '$1$2')
    .trim();
}

// Reads a PDF's text; '' when pdf.js finds the file broken or password-protected. A failed pdf.js load throws.
export async function pdfText(bytes: ArrayBuffer): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  if (!workerSet) {
    const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    workerSet = true;
  }
  // pdf.js transfers the buffer it is given to its worker, so it gets a copy
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)) });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      pages.push(joinTextItems(content.items.filter((item) => 'str' in item)));
    }
    return pages.join('\n').normalize('NFKC');
  } catch (error) {
    if (error instanceof pdfjs.InvalidPDFException || error instanceof pdfjs.PasswordException) return '';
    throw error;
  } finally {
    await task.destroy();
  }
}

// A PDF that pdf.js cannot read counts as having no text
export async function resumeText(input: { pdf: ArrayBuffer | null; tex: string | null }): Promise<string> {
  if (input.pdf) {
    const text = (await pdfText(input.pdf)).trim();
    if (text !== '') return text;
  }
  return input.tex ? detex(input.tex).trim() : '';
}

// Extracts and stores the text the first time; '' is stored too, so it is never retried. Nothing is stored when extraction throws.
export async function ensureResumeText(resume: Resume): Promise<string> {
  if (resume.text !== undefined) return resume.text;
  const pdf = await getResumePdf(resume.id);
  const text = await resumeText({ pdf: pdf?.bytes ?? null, tex: resume.tex });
  await setResumeText(resume.id, text);
  return text;
}

export function wordCount(text: string): number {
  return text.split(/\s+/).filter((word) => word !== '').length;
}
