import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { makeBackup, restoreBackup, type Backup } from '../../src/lib/backup';
import { getAnswerLog } from '../../src/lib/storage/answerLog';
import { listApplications, saveApplications } from '../../src/lib/storage/applications';
import { getMaster } from '../../src/lib/storage/master';
import { getMemory, REMEMBERED_KEY } from '../../src/lib/storage/memory';
import { EMPTY_PROFILE, getProfile } from '../../src/lib/storage/profile';
import { addResume, getResumePdf, listResumes } from '../../src/lib/storage/resumes';
import { DEFAULT_SETTINGS, getSettings } from '../../src/lib/storage/settings';
import { newApplication } from '../../src/lib/tracker/status';

const PDF_BYTES = new Uint8Array([37, 80, 68, 70, 0, 255, 128, 10]);

async function wipeDb() {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('applykit');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function seed() {
  await browser.storage.local.set({
    profile: { ...EMPTY_PROFILE, firstName: 'Ada', skills: ['Go'] },
    settings: { ...DEFAULT_SETTINGS, apiKey: 'sk-x', model: 'm1' },
    master: { text: 'Everything', updatedAt: 5 },
    memory: { notes: [{ id: 'n1', text: 'Plain words', source: 'manual', at: 1 }], answers: [] },
    answerLog: [{ question: 'Why?', answer: 'Because', url: 'https://example.com', at: 2 }],
  });
  await addResume({ name: 'Main', pdf: { name: 'main.pdf', type: 'application/pdf', bytes: PDF_BYTES.slice().buffer }, text: 'Go' });
  await saveApplications([
    newApplication({ title: 'Engineer', company: 'Acme' }, '2026-12-01'),
    newApplication({ title: 'Designer', company: 'Globex', status: 'Applied' }, '2026-12-02'),
  ]);
}

async function snapshot() {
  return {
    local: await browser.storage.local.get(null),
    resumes: await listResumes(),
    applications: await listApplications(),
  };
}

const channels: BroadcastChannel[] = [];

beforeEach(async () => {
  fakeBrowser.reset();
  await wipeDb();
});

afterEach(() => {
  for (const channel of channels.splice(0)) channel.close();
});

describe('backup', () => {
  it('backup holds everything and leaves out the key', async () => {
    await seed();
    const backup = await makeBackup({ includeApiKey: false });
    expect(Object.keys(backup).sort()).toEqual(
      ['answerLog', 'applications', 'exportedAt', 'format', 'master', 'memory', 'profile', 'resumes', 'settings', 'version'].sort(),
    );
    expect(backup.format).toBe('applykit-backup');
    expect(backup.version).toBe(1);
    expect(backup.settings.apiKey).toBe('');
    expect(backup.settings.model).toBe('m1');
    expect(backup.resumes[0]?.pdf?.base64).toBe(btoa(String.fromCharCode(...PDF_BYTES)));
    expect(backup.applications).toHaveLength(2);
  });

  it('includes the key when asked', async () => {
    await seed();
    expect((await makeBackup({ includeApiKey: true })).settings.apiKey).toBe('sk-x');
  });

  it('restore round trips', async () => {
    await seed();
    const before = {
      profile: await getProfile(),
      settings: await getSettings(),
      master: await getMaster(),
      memory: await getMemory(),
      log: await getAnswerLog(),
      resumes: await listResumes(),
      applications: await listApplications(),
    };
    const backup = JSON.parse(JSON.stringify(await makeBackup({ includeApiKey: false }))) as unknown;
    fakeBrowser.reset();
    await wipeDb();
    await browser.storage.local.set({ settings: { ...DEFAULT_SETTINGS, apiKey: 'sk-now' } });

    expect(await restoreBackup(backup)).toEqual({ applications: 2, resumes: 1 });

    expect(await getProfile()).toEqual(before.profile);
    expect(await getSettings()).toEqual({ ...before.settings, apiKey: 'sk-now' });
    expect(await getMaster()).toEqual(before.master);
    expect(await getMemory()).toEqual(before.memory);
    expect(await getAnswerLog()).toEqual(before.log);
    expect(await listResumes()).toEqual(before.resumes);
    expect(await listApplications()).toEqual(before.applications);
    const pdf = await getResumePdf(before.resumes[0]?.id ?? '');
    expect(pdf?.name).toBe('main.pdf');
    expect(new Uint8Array(pdf?.bytes ?? new ArrayBuffer(0))).toEqual(PDF_BYTES);
  });

  it('restore keeps the current key when the backup has none', async () => {
    await seed();
    const backup = await makeBackup({ includeApiKey: false });
    await browser.storage.local.set({ settings: { ...DEFAULT_SETTINGS, apiKey: 'sk-kept' } });
    await restoreBackup(backup);
    expect((await getSettings()).apiKey).toBe('sk-kept');

    const withKey = await makeBackup({ includeApiKey: true });
    await browser.storage.local.set({ settings: { ...DEFAULT_SETTINGS, apiKey: 'sk-other' } });
    await restoreBackup(withKey);
    expect((await getSettings()).apiKey).toBe('sk-kept');
  });

  it('restore keeps the current key only for the same endpoint', async () => {
    await seed();
    const backup = await makeBackup({ includeApiKey: false });
    await browser.storage.local.set({ settings: { ...DEFAULT_SETTINGS, apiKey: 'sk-kept' } });
    await restoreBackup(backup);
    expect(await getSettings()).toMatchObject({ baseUrl: DEFAULT_SETTINGS.baseUrl, apiKey: 'sk-kept' });

    await browser.storage.local.set({ settings: { ...DEFAULT_SETTINGS, apiKey: 'sk-kept' } });
    await restoreBackup({ ...backup, settings: { ...backup.settings, baseUrl: 'https://elsewhere.example/v1' } });
    expect(await getSettings()).toMatchObject({ baseUrl: 'https://elsewhere.example/v1', apiKey: '' });
  });

  it('invalid backup writes nothing', async () => {
    await seed();
    const good = await makeBackup({ includeApiKey: false });
    const [first, second] = good.applications;
    const [resume] = good.resumes;
    if (!first || !second || !resume) throw new Error('seed failed');
    const withoutApplications: Partial<Backup> = { ...good };
    delete withoutApplications.applications;
    const cases: [unknown, string][] = [
      [{ ...good, format: 'something-else' }, "This isn't an Applykit backup"],
      [{ ...good, version: 2 }, 'This backup is from a newer Applykit'],
      [withoutApplications, 'The backup is missing applications'],
      [{ ...good, applications: [first, { ...second, status: 'Pending' }] }, 'Job 2 in the backup is damaged'],
      [{ ...good, settings: null }, "The backup's settings is damaged"],
      [{ ...good, profile: { ...good.profile, skills: 'Go' } }, "The backup's profile is damaged"],
      [{ ...good, profile: { ...good.profile, skills: ['Go', 3] } }, "The backup's profile is damaged"],
      [{ ...good, profile: { ...good.profile, skills: undefined } }, "The backup's profile is damaged"],
      [{ ...good, resumes: [{ ...resume, pdf: { name: 'x.pdf', type: 'application/pdf', base64: '%%%' } }] }, 'Resume 1 in the backup is damaged'],
    ];
    const brokenJobs: Record<string, unknown>[] = [
      { location: undefined },
      { jobType: 3 },
      { source: null },
      { postingUrl: undefined },
      { applicationUrl: undefined },
      { notes: undefined },
      { history: undefined },
      { history: [{ status: 'Pending', date: '2026-12-01' }] },
      { history: [{ status: 'Saved' }] },
      { appliedDate: undefined },
      { appliedDate: 5 },
      { archived: 'no' },
      { dateArchived: undefined },
      { posting: undefined },
      { posting: { title: 'x' } },
      { keywords: undefined },
      { keywords: { title: 'x', company: 'y', location: '', high: [], low: [{ term: 'Go' }] } },
      { resume: undefined },
      { resume: { resumeId: 'r', name: 'Main', score: '80' } },
      { answers: undefined },
      { answers: [{ question: 'Why?', answer: 'Because' }] },
      { createdAt: undefined },
      { updatedAt: '5' },
    ];
    for (const broken of brokenJobs) {
      cases.push([{ ...good, applications: [first, { ...second, ...broken }] }, 'Job 2 in the backup is damaged']);
    }
    const brokenResumes: Record<string, unknown>[] = [
      { isDefault: undefined },
      { pdfName: undefined },
      { tex: 5 },
      { updatedAt: undefined },
      { text: 5 },
    ];
    for (const broken of brokenResumes) {
      cases.push([{ ...good, resumes: [{ ...resume, ...broken }] }, 'Resume 1 in the backup is damaged']);
    }
    const before = await snapshot();
    for (const [data, message] of cases) {
      await expect(restoreBackup(data)).rejects.toThrow(new Error(message));
      expect(await snapshot()).toEqual(before);
    }
  });

  it('restore clears remembered', async () => {
    await seed();
    const backup: Backup = await makeBackup({ includeApiKey: false });
    await browser.storage.session.set({ [REMEMBERED_KEY]: [{ text: 'Remembered: x', undo: { kind: 'note', id: 'n1' }, undoId: 'u1', at: 1 }] });
    await restoreBackup(backup);
    expect((await browser.storage.session.get(REMEMBERED_KEY))[REMEMBERED_KEY]).toBeUndefined();
  });

  it('restore announces itself as restored', async () => {
    await seed();
    const backup = await makeBackup({ includeApiKey: false });
    const heard: unknown[] = [];
    const channel = new BroadcastChannel('applykit-applications');
    channels.push(channel);
    channel.onmessage = (event: MessageEvent) => heard.push(event.data);
    await restoreBackup(backup);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(heard).toContain('restored');
  });
});
