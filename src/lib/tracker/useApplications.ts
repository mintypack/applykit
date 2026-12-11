import { useCallback, useEffect, useState } from 'react';
import { listApplications, onApplicationsChanged, saveApplication } from '../storage/applications';
import type { ActiveStatus, Application } from '../types';
import { CLOSED_STATUSES } from './status';

export function useApplications(): {
  apps: Application[];
  error: string;
  reload: () => Promise<void>;
  save: (app: Application) => Promise<void>;
} {
  const [apps, setApps] = useState<Application[]>([]);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    setApps(await listApplications());
  }, []);

  // Every write posts a broadcast, so the writing view re-reads through the same path
  const save = useCallback(async (app: Application) => {
    await saveApplication(app);
  }, []);

  useEffect(() => {
    let alive = true;
    const load = () =>
      void listApplications().then(
        (all) => {
          if (!alive) return;
          setApps(all);
          setError('');
        },
        (failure: unknown) => {
          if (alive) setError(failure instanceof Error ? failure.message : String(failure));
        },
      );
    load();
    const stop = onApplicationsChanged(load);
    return () => {
      alive = false;
      stop();
    };
  }, []);

  return { apps, error, reload, save };
}

export function filterApplications(
  apps: Application[],
  query: string,
  filter: 'All' | ActiveStatus | 'Closed',
): Application[] {
  const needle = query.trim().toLowerCase();
  return apps.filter((app) => {
    if (filter === 'Closed' ? !(CLOSED_STATUSES as readonly string[]).includes(app.status) : filter !== 'All' && app.status !== filter) {
      return false;
    }
    return needle === '' || app.title.toLowerCase().includes(needle) || app.company.toLowerCase().includes(needle);
  });
}
