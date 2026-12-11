import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { beforeEach, describe, expect, it } from 'vitest';
import { listApplications } from '../../../src/lib/storage/applications';
import { withDb } from '../../../src/lib/storage/db';
import { listResumes } from '../../../src/lib/storage/resumes';

beforeEach(async () => {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('applykit');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
});

describe('database upgrades', () => {
  it('upgrades a version 1 database and keeps its resumes', async () => {
    const old = await openDB('applykit', 1, {
      upgrade(db) {
        db.createObjectStore('resumes', { keyPath: 'id' });
        db.createObjectStore('resumePdfs');
      },
    });
    await old.put('resumes', { id: 'r1', name: 'Old', isDefault: true, pdfName: null, tex: null, updatedAt: 1 });
    old.close();
    expect((await listResumes()).map((r) => r.id)).toEqual(['r1']);
    expect(await listApplications()).toEqual([]);
  });

  it('closes an open connection when a newer version opens', async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = withDb(() => held);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const newer = await openDB('applykit', 3);
    newer.close();
    release();
    await running;
  });
});
