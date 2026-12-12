// @vitest-environment node
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureResumeText } from '../../../src/lib/resume/text';
import { addResume, listResumes } from '../../../src/lib/storage/resumes';
import { minimalPdf } from '../../helpers/minimalPdf';

vi.mock('pdfjs-dist', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

beforeEach(async () => {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('applykit');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
});

describe('ensureResumeText when pdf.js fails to load', () => {
  it('stores nothing, so the next view tries again', async () => {
    const resume = await addResume({ name: 'A', pdf: { name: 'r.pdf', type: 'application/pdf', bytes: minimalPdf(['Kafka']).buffer } });
    await expect(ensureResumeText(resume)).rejects.toThrow(Error);
    expect((await listResumes())[0]?.text).toBeUndefined();
  });
});
