import { openDB } from 'idb';
import type { IDBPDatabase } from 'idb';
import type { Application, Resume, ResumePdf } from '../types';

export const DB_NAME = 'applykit';
export const DB_VERSION = 2;
export const STORES = { resumes: 'resumes', pdfs: 'resumePdfs', applications: 'applications' } as const;

const BLOCKED_MESSAGE = 'Close other Applykit tabs and try again';

// A connection is opened per call and closed afterwards, so nothing stale survives a deleted database.
export async function withDb<T>(run: (db: IDBPDatabase) => Promise<T>): Promise<T> {
  let rejectBlocked: (error: Error) => void = () => {};
  const blockedOpen = new Promise<never>((_, reject) => {
    rejectBlocked = reject;
  });
  let blocked = false;
  const opening = openDB(DB_NAME, DB_VERSION, {
    upgrade(upgrade, oldVersion) {
      if (oldVersion < 1) {
        upgrade.createObjectStore(STORES.resumes, { keyPath: 'id' });
        upgrade.createObjectStore(STORES.pdfs);
      }
      if (oldVersion < 2) upgrade.createObjectStore(STORES.applications, { keyPath: 'id' });
    },
    blocked() {
      blocked = true;
      rejectBlocked(new Error(BLOCKED_MESSAGE));
    },
    blocking() {
      void opening.then((db) => db.close());
    },
  });
  // A blocked open that finally succeeds has no caller left to close it.
  void opening.then(
    (db) => {
      if (blocked) db.close();
    },
    () => {},
  );
  const db = await Promise.race([opening, blockedOpen]);
  try {
    return await run(db);
  } finally {
    db.close();
  }
}

// Clears the resume, PDF and application stores and writes the given records in one transaction
export async function replaceStores(input: { resumes: Resume[]; pdfs: [string, ResumePdf][]; applications: Application[] }): Promise<void> {
  await withDb(async (db) => {
    const tx = db.transaction([STORES.resumes, STORES.pdfs, STORES.applications], 'readwrite');
    const resumes = tx.objectStore(STORES.resumes);
    const pdfs = tx.objectStore(STORES.pdfs);
    const applications = tx.objectStore(STORES.applications);
    await Promise.all([
      resumes.clear(),
      pdfs.clear(),
      applications.clear(),
      ...input.resumes.map((resume) => resumes.put(resume)),
      ...input.pdfs.map(([id, pdf]) => pdfs.put(pdf, id)),
      ...input.applications.map((app) => applications.put(app)),
      tx.done,
    ]);
  });
}
