import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  attachAnswer,
  deleteApplication,
  getApplication,
  listApplications,
  notifyApplicationsChanged,
  onApplicationsChanged,
  saveApplication,
  saveApplications,
} from '../../../src/lib/storage/applications';
import { newApplication } from '../../../src/lib/tracker/status';

const channels: BroadcastChannel[] = [];
const unsubscribers: Array<() => void> = [];

function openChannel(): BroadcastChannel {
  const channel = new BroadcastChannel('applykit-applications');
  channels.push(channel);
  return channel;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

beforeEach(async () => {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('applykit');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
});

afterEach(() => {
  for (const channel of channels.splice(0)) channel.close();
  for (const unsubscribe of unsubscribers.splice(0)) unsubscribe();
});

describe('application store', () => {
  it('saves, lists newest status first, and deletes', async () => {
    const a = newApplication({ title: 'A', company: 'C' }, '2026-12-01');
    const b = newApplication({ title: 'B', company: 'C' }, '2026-12-05');
    const c = newApplication({ title: 'C', company: 'C' }, '2026-12-03');
    await saveApplication(a);
    await saveApplication(b);
    await saveApplication(c);
    expect((await listApplications()).map((x) => x.statusDate)).toEqual(['2026-12-05', '2026-12-03', '2026-12-01']);
    await deleteApplication(c.id);
    expect((await listApplications()).map((x) => x.id)).toEqual([b.id, a.id]);
  });

  it('saveApplication stamps updatedAt and returns the stored copy', async () => {
    const app = newApplication({ title: 'A', company: 'C' }, '2026-12-01');
    const saved = await saveApplication({ ...app, updatedAt: 0 });
    expect(saved.updatedAt).toBeGreaterThan(0);
    expect(await getApplication(app.id)).toEqual(saved);
  });

  it('saveApplications writes all in one go and broadcasts once', async () => {
    const received: unknown[] = [];
    const channel = openChannel();
    channel.onmessage = (event) => received.push(event.data);
    const apps = ['A', 'B', 'C'].map((title) => newApplication({ title, company: 'C' }, '2026-12-01'));
    await saveApplications(apps);
    await wait(50);
    expect(received).toEqual(['changed']);
    expect(await listApplications()).toHaveLength(3);
  });

  it('notifyApplicationsChanged posts its kind', async () => {
    const received: unknown[] = [];
    const heard: string[] = [];
    const channel = openChannel();
    channel.onmessage = (event) => received.push(event.data);
    unsubscribers.push(onApplicationsChanged((kind) => heard.push(kind)));
    notifyApplicationsChanged('restored');
    await wait(50);
    expect(received).toEqual(['restored']);
    expect(heard).toEqual(['restored']);
  });

  it('getApplication returns null for an unknown id', async () => {
    expect(await getApplication('nope')).toBeNull();
  });

  it('attachAnswer appends to the matching application only', async () => {
    const posting = 'https://jobs.lever.co/acme/123';
    const matching = newApplication({ title: 'A', company: 'C', postingUrl: posting });
    const other = newApplication({ title: 'B', company: 'C', postingUrl: 'https://jobs.lever.co/acme/456' });
    await saveApplications([matching, other]);
    const answer = { question: 'Why us?', answer: 'Payments.', at: 7 };

    expect(await attachAnswer(`${posting}/apply`, answer)).toBe(true);
    expect((await getApplication(matching.id))?.answers).toEqual([answer]);
    expect((await getApplication(other.id))?.answers).toEqual([]);
    expect(await attachAnswer('https://elsewhere.example.com/jobs/1', answer)).toBe(false);
    expect((await getApplication(matching.id))?.answers).toEqual([answer]);
  });
});
