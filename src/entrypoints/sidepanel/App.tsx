import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { draftRequestKey } from '@/lib/draftRequest';
import { onApplicationsChanged } from '@/lib/storage/applications';
import { ApplyTab } from '@/ui/ApplyTab';
import { ProfileTab } from '@/ui/ProfileTab';
import { SettingsTab } from '@/ui/SettingsTab';
import { TrackerTab } from '@/ui/TrackerTab';

const TABS = [
  { id: 'apply', label: 'Apply', Component: ApplyTab },
  { id: 'tracker', label: 'Tracker', Component: TrackerTab },
  { id: 'profile', label: 'Profile', Component: ProfileTab },
  { id: 'settings', label: 'Settings', Component: SettingsTab },
] as const;

type TabId = (typeof TABS)[number]['id'];

export function App() {
  const [active, setActive] = useState<TabId>('apply');
  const current = TABS.find((tab) => tab.id === active) ?? TABS[0];

  // A restore replaced every store, so the panel loads again from scratch
  useEffect(
    () =>
      onApplicationsChanged((kind) => {
        if (kind === 'restored') location.reload();
      }),
    [],
  );

  // A Draft button pressed on the active tab brings the Apply tab forward, where its card takes the request
  useEffect(() => {
    let alive = true;
    let requestKey: string | null = null;
    const refresh = () =>
      void browser.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
        if (!alive) return;
        requestKey = tab?.id === undefined ? null : draftRequestKey(tab.id);
        if (requestKey === null) return;
        const readKey = requestKey;
        void browser.storage.session.get(readKey).then((stored) => {
          if (alive && stored[readKey]) setActive('apply');
        });
      });
    refresh();
    browser.tabs.onActivated.addListener(refresh);
    const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'session' && requestKey !== null && changes[requestKey]?.newValue) setActive('apply');
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => {
      alive = false;
      browser.tabs.onActivated.removeListener(refresh);
      browser.storage.onChanged.removeListener(onChanged);
    };
  }, []);

  return (
    <div className="shell">
      <nav className="nav" role="tablist">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={tab.id === active}
            className={tab.id === active ? 'on' : undefined}
            onClick={() => setActive(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>
      <main className="grow" role="tabpanel">
        <current.Component />
      </main>
    </div>
  );
}
