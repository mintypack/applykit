import { jobKey, urlMatches } from '../tracker/identity';
import type { Application, GivenAnswer } from '../types';
import { STORES, withDb } from './db';

type ChangeKind = 'changed' | 'restored';

const CHANNEL = 'applykit-applications';
let channel: BroadcastChannel | null = null;

export function notifyApplicationsChanged(kind: ChangeKind): void {
  channel ??= new BroadcastChannel(CHANNEL);
  channel.postMessage(kind);
}

// Each listener gets its own channel object, so the writing page hears its own writes too.
export function onApplicationsChanged(listener: (kind: ChangeKind) => void): () => void {
  const own = new BroadcastChannel(CHANNEL);
  own.onmessage = (event: MessageEvent<ChangeKind>) => listener(event.data);
  return () => own.close();
}

export async function listApplications(): Promise<Application[]> {
  const all: Application[] = await withDb((db) => db.getAll(STORES.applications));
  return all.sort((a, b) => b.statusDate.localeCompare(a.statusDate) || b.updatedAt - a.updatedAt);
}

export async function getApplication(id: string): Promise<Application | null> {
  const found: Application | undefined = await withDb((db) => db.get(STORES.applications, id));
  return found ?? null;
}

export async function saveApplication(app: Application): Promise<Application> {
  const stored = { ...app, updatedAt: Date.now() };
  await withDb((db) => db.put(STORES.applications, stored));
  notifyApplicationsChanged('changed');
  return stored;
}

export async function saveApplications(apps: Application[]): Promise<void> {
  const updatedAt = Date.now();
  await withDb(async (db) => {
    const tx = db.transaction(STORES.applications, 'readwrite');
    for (const app of apps) await tx.store.put({ ...app, updatedAt });
    await tx.done;
  });
  notifyApplicationsChanged('changed');
}

export async function deleteApplication(id: string): Promise<void> {
  await withDb((db) => db.delete(STORES.applications, id));
  notifyApplicationsChanged('changed');
}

// Appends the answer to the first application on the same job as the url; false when none is
export async function attachAnswer(url: string, answer: GivenAnswer): Promise<boolean> {
  const key = jobKey(url);
  const app = (await listApplications()).find((entry) => urlMatches(entry, key));
  if (!app) return false;
  await saveApplication({ ...app, answers: [...app.answers, answer] });
  return true;
}
