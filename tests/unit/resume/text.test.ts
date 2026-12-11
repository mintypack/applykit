// @vitest-environment node
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureResumeText, joinTextItems, pdfText, resumeText, wordCount } from '../../../src/lib/resume/text';
import { addResume, getResumePdf, listResumes } from '../../../src/lib/storage/resumes';
import { minimalPdf } from '../../helpers/minimalPdf';

vi.mock('pdfjs-dist', () => import('pdfjs-dist/legacy/build/pdf.mjs'));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({
  default: import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs'),
}));
vi.mock('../../../src/lib/storage/resumes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/lib/storage/resumes')>();
  return { ...actual, getResumePdf: vi.fn(actual.getResumePdf) };
});

const TEX = '\\begin{document}\\resumeItem{Built Kafka consumers}\\end{document}';

function pdfOf(bytes: ArrayBuffer) {
  return { name: 'r.pdf', type: 'application/pdf', bytes };
}

beforeEach(async () => {
  vi.mocked(getResumePdf).mockClear();
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('applykit');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
});

describe('joinTextItems', () => {
  it('joins text items into lines', () => {
    expect(joinTextItems([{ str: 'Built' }, { str: 'APIs', hasEOL: true }, { str: 'in  Go' }])).toBe('Built APIs\nin Go');
  });

  it('joins a hyphen split at a line end', () => {
    expect(joinTextItems([{ str: 'Kuber-', hasEOL: true }, { str: 'netes' }])).toBe('Kubernetes');
  });
});

describe('pdfText', () => {
  it('pdfText reads a generated pdf and leaves the bytes intact', async () => {
    const bytes = minimalPdf(['Python and AWS', 'Kafka']).buffer;
    const length = bytes.byteLength;
    const text = await pdfText(bytes);
    expect(text).toContain('Python and AWS');
    expect(text).toContain('Kafka');
    expect(bytes.byteLength).toBe(length);
  });
});

describe('resumeText', () => {
  it('image-only pdf stores empty text', async () => {
    expect(await resumeText({ pdf: minimalPdf([]).buffer, tex: null })).toBe('');
  });

  it('falls back to the tex', async () => {
    expect(await resumeText({ pdf: null, tex: TEX })).toContain('Built Kafka consumers');
  });
});

describe('ensureResumeText', () => {
  const broken = () => pdfOf(new TextEncoder().encode('not a pdf').buffer);

  it('a pdf that fails to parse stores empty text', async () => {
    const resume = await addResume({ name: 'A', pdf: broken() });
    expect(await ensureResumeText(resume)).toBe('');
    expect((await listResumes())[0]?.text).toBe('');
  });

  it('a pdf that fails to parse falls back to the tex', async () => {
    const resume = await addResume({ name: 'A', pdf: broken(), tex: TEX });
    expect(await ensureResumeText(resume)).toContain('Built Kafka consumers');
    expect((await listResumes())[0]?.text).toContain('Built Kafka consumers');
  });

  it('ensureResumeText extracts once', async () => {
    await addResume({ name: 'A', pdf: pdfOf(minimalPdf(['Kafka']).buffer) });
    const [stored] = await listResumes();
    expect(stored?.text).toBeUndefined();
    expect(await ensureResumeText(stored!)).toContain('Kafka');
    expect(getResumePdf).toHaveBeenCalledTimes(1);
    const [again] = await listResumes();
    expect(again?.text).toContain('Kafka');
    expect(await ensureResumeText(again!)).toContain('Kafka');
    expect(getResumePdf).toHaveBeenCalledTimes(1);
  });
});

describe('wordCount', () => {
  it('counts words', () => {
    expect(wordCount('  one two\nthree ')).toBe(3);
    expect(wordCount('')).toBe(0);
  });
});
