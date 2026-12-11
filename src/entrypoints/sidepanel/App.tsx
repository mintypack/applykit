import { useState } from 'react';
import { ProfileTab } from '@/ui/ProfileTab';
import { SettingsTab } from '@/ui/SettingsTab';

function Apply() {
  return <p className="placeholder">Open an application page to autofill it.</p>;
}

const TABS = [
  { id: 'apply', label: 'Apply', Component: Apply },
  { id: 'profile', label: 'Profile', Component: ProfileTab },
  { id: 'settings', label: 'Settings', Component: SettingsTab },
] as const;

type TabId = (typeof TABS)[number]['id'];

export function App() {
  const [active, setActive] = useState<TabId>('apply');
  const current = TABS.find((tab) => tab.id === active) ?? TABS[0];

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
