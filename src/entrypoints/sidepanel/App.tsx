import { useState } from 'react';

function Apply() {
  return <p className="placeholder">Open an application page to autofill it.</p>;
}

function Profile() {
  return <p className="placeholder">Your profile will live here.</p>;
}

function Settings() {
  return <p className="placeholder">Endpoint and model settings will live here.</p>;
}

const TABS = [
  { id: 'apply', label: 'Apply', Component: Apply },
  { id: 'profile', label: 'Profile', Component: Profile },
  { id: 'settings', label: 'Settings', Component: Settings },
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
