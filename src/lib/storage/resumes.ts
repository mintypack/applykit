import type { Resume, ResumePdf, ResumePdfWire } from '../types';
import { STORES, withDb } from './db';

const RESUMES = STORES.resumes;
const PDFS = STORES.pdfs;
const CHUNK = 0x8000;

function toBase64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i += CHUNK) {
    binary += String.fromCharCode(...view.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

function sortResumes(resumes: Resume[]): Resume[] {
  return resumes.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
}

export async function listResumes(): Promise<Resume[]> {
  return withDb(async (db) => sortResumes(await db.getAll(RESUMES)));
}

export async function getDefaultResume(): Promise<Resume | null> {
  const all = await listResumes();
  return all.find((r) => r.isDefault) ?? null;
}

export async function addResume(input: { name: string; pdf?: ResumePdf; tex?: string; text?: string }): Promise<Resume> {
  return withDb(async (db) => {
    const tx = db.transaction([RESUMES, PDFS], 'readwrite');
    const resumes = tx.objectStore(RESUMES);
    const resume: Resume = {
      id: crypto.randomUUID(),
      name: input.name,
      isDefault: (await resumes.count()) === 0,
      pdfName: input.pdf?.name ?? null,
      tex: input.tex ?? null,
      updatedAt: Date.now(),
      ...(input.text !== undefined && { text: input.text }),
    };
    await resumes.put(resume);
    if (input.pdf) await tx.objectStore(PDFS).put(input.pdf, resume.id);
    await tx.done;
    return resume;
  });
}

export async function setDefaultResume(id: string): Promise<void> {
  await withDb(async (db) => {
    const tx = db.transaction(RESUMES, 'readwrite');
    const store = tx.objectStore(RESUMES);
    if (!(await store.get(id))) return;
    for (const resume of await store.getAll()) {
      const isDefault = resume.id === id;
      if (resume.isDefault !== isDefault) await store.put({ ...resume, isDefault });
    }
    await tx.done;
  });
}

export async function deleteResume(id: string): Promise<void> {
  await withDb(async (db) => {
    const tx = db.transaction([RESUMES, PDFS], 'readwrite');
    const store = tx.objectStore(RESUMES);
    const removed: Resume | undefined = await store.get(id);
    await store.delete(id);
    await tx.objectStore(PDFS).delete(id);
    if (removed?.isDefault) {
      const next = sortResumes(await store.getAll())[0];
      if (next) await store.put({ ...next, isDefault: true });
    }
    await tx.done;
  });
}

export async function setResumeText(id: string, text: string): Promise<void> {
  await withDb(async (db) => {
    const tx = db.transaction(RESUMES, 'readwrite');
    const store = tx.objectStore(RESUMES);
    const resume: Resume | undefined = await store.get(id);
    if (resume) await store.put({ ...resume, text });
    await tx.done;
  });
}

export async function getResumePdf(id: string): Promise<ResumePdf | null> {
  const pdf: ResumePdf | undefined = await withDb((db) => db.get(PDFS, id));
  return pdf ?? null;
}

export async function getResumePdfWire(id: string): Promise<ResumePdfWire | null> {
  const pdf = await getResumePdf(id);
  if (!pdf) return null;
  return { name: pdf.name, type: pdf.type, base64: toBase64(pdf.bytes) };
}
