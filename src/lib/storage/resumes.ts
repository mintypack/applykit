import { openDB } from 'idb';
import type { IDBPDatabase } from 'idb';
import type { Resume, ResumePdf, ResumePdfWire } from '../types';

const DB_NAME = 'applykit';
const RESUMES = 'resumes';
const PDFS = 'resumePdfs';
const CHUNK = 0x8000;

// A connection is opened per call and closed afterwards, so nothing stale survives a deleted database.
async function withDb<T>(run: (db: IDBPDatabase) => Promise<T>): Promise<T> {
  const db = await openDB(DB_NAME, 1, {
    upgrade(upgrade) {
      upgrade.createObjectStore(RESUMES, { keyPath: 'id' });
      upgrade.createObjectStore(PDFS);
    },
  });
  try {
    return await run(db);
  } finally {
    db.close();
  }
}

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

export async function addResume(input: { name: string; pdf?: ResumePdf; tex?: string }): Promise<Resume> {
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

export async function getResumePdfWire(id: string): Promise<ResumePdfWire | null> {
  const pdf: ResumePdf | undefined = await withDb((db) => db.get(PDFS, id));
  if (!pdf) return null;
  return { name: pdf.name, type: pdf.type, base64: toBase64(pdf.bytes) };
}
