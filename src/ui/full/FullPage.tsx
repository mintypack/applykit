import { useEffect, useState } from 'react';
import type { Application, Status } from '@/lib/types';
import { deleteApplication, onApplicationsChanged, saveApplications } from '@/lib/storage/applications';
import { setStatus } from '@/lib/tracker/status';
import { filterApplications, useApplications } from '@/lib/tracker/useApplications';
import { CsvActions } from '../CsvActions';
import { MasterSection } from '../MasterSection';
import { ProfileForm } from '../ProfileForm';
import { ResumesSection } from '../ResumesSection';
import { SettingsTab } from '../SettingsTab';
import { Board } from './Board';
import { CardDrawer } from './CardDrawer';
import { Table } from './Table';

const PAGES = [
  { id: 'tracker', label: 'Tracker' },
  { id: 'profile', label: 'Profile' },
  { id: 'resumes', label: 'Resumes' },
  { id: 'settings', label: 'Settings' },
] as const;

type PageId = (typeof PAGES)[number]['id'];
type View = 'Board' | 'Table';

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function FullPage() {
  const { apps, error, save } = useApplications();
  const [page, setPage] = useState<PageId>('tracker');
  const [query, setQuery] = useState('');
  const [view, setView] = useState<View>('Board');
  const [openId, setOpenId] = useState<string | null>(null);
  const [problem, setProblem] = useState('');

  // A restore replaced every store, so the page loads again from scratch
  useEffect(
    () =>
      onApplicationsChanged((kind) => {
        if (kind === 'restored') location.reload();
      }),
    [],
  );

  const visible = filterApplications(apps, query, 'All');
  const opened = apps.find((app) => app.id === openId) ?? null;

  const attempt = (work: Promise<void>) => {
    setProblem('');
    work.catch((e: unknown) => setProblem(messageOf(e)));
  };

  const moveMany = (selected: Application[], status: Status) =>
    attempt(saveApplications(selected.map((app) => setStatus(app, status))));

  return (
    <div className="full">
      <header className="full-bar">
        <h1>Applykit</h1>
        <nav className="nav" role="tablist">
          {PAGES.map((entry) => (
            <button
              key={entry.id}
              role="tab"
              type="button"
              aria-selected={entry.id === page}
              className={entry.id === page ? 'on' : undefined}
              onClick={() => setPage(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </nav>
        {page === 'tracker' && (
          <div className="full-tools">
            <input
              type="search"
              className="full-search"
              aria-label="Search company or title"
              placeholder="Search company or title"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="seg">
              {(['Board', 'Table'] as const).map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={name === view}
                  className={name === view ? 'on' : undefined}
                  onClick={() => setView(name)}
                >
                  {name}
                </button>
              ))}
            </div>
            <CsvActions />
          </div>
        )}
      </header>

      {page === 'tracker' && (
        <main className={opened ? 'full-body with-drawer' : 'full-body'} role="tabpanel">
          <div className="full-main">
            {(error || problem) && <p className="status bad">{error || problem}</p>}
            {view === 'Board' && (
              <Board
                apps={visible}
                onMove={(app, status) => attempt(save(setStatus(app, status)))}
                onOpen={setOpenId}
              />
            )}
            {view === 'Table' && <Table apps={visible} onOpen={setOpenId} onMoveMany={moveMany} />}
          </div>
          {opened && (
            <CardDrawer
              key={opened.id}
              app={opened}
              onSave={(app) => attempt(save(app))}
              onDelete={(id) => attempt(deleteApplication(id).then(() => setOpenId(null)))}
              onClose={() => setOpenId(null)}
            />
          )}
        </main>
      )}
      {page === 'profile' && (
        <main className="full-page" role="tabpanel">
          <ProfileForm />
        </main>
      )}
      {page === 'resumes' && (
        <main className="full-page" role="tabpanel">
          <div className="stack">
            <ResumesSection />
            <MasterSection />
          </div>
        </main>
      )}
      {page === 'settings' && (
        <main className="full-page" role="tabpanel">
          <SettingsTab />
        </main>
      )}
    </div>
  );
}
