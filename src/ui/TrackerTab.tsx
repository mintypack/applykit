import { useState } from 'react';
import { browser } from 'wxt/browser';
import { filterApplications, useApplications } from '@/lib/tracker/useApplications';
import { ACTIVE_STATUSES, STATUSES, formatShortDate, setStatus, statusClass } from '@/lib/tracker/status';
import type { ActiveStatus, Application, Status } from '@/lib/types';
import { CsvActions } from './CsvActions';
import { messageOf } from '@/lib/errors';

type Filter = 'All' | ActiveStatus | 'Closed';

const PAGE = 100;

function countFor(apps: Application[], filter: Filter): number {
  return filterApplications(apps, '', filter).length;
}

function TrackerRow({ app, save }: { app: Application; save: (app: Application) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const url = app.postingUrl || app.applicationUrl;
  const subtitle = app.location ? `${app.company}, ${app.location}` : app.company;
  return (
    <li className="tracker-row">
      <button type="button" className="tracker-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="card-title">{app.title}</span>
        <span className="meta">{subtitle}</span>
        <span className="meta">
          <span className={statusClass(app.status)}>{app.status}</span>
          {` ${formatShortDate(app.statusDate)}`}
        </span>
      </button>
      {open && (
        <dl className="tracker-detail">
          <dt>Resume</dt>
          <dd>{app.resume ? `${app.resume.name}${app.resume.score === null ? '' : ` ${app.resume.score}%`}` : 'None recorded'}</dd>
          <dt>Status</dt>
          <dd>
            <select
              aria-label={`Status of ${app.title}`}
              value={app.status}
              onChange={(e) => void save(setStatus(app, e.target.value as Status))}
            >
              {STATUSES.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </dd>
          {url && (
            <>
              <dt>Posting</dt>
              <dd>
                <a href={url} target="_blank" rel="noreferrer">
                  Open
                </a>
              </dd>
            </>
          )}
        </dl>
      )}
    </li>
  );
}

export function TrackerTab() {
  const { apps, error, save } = useApplications();
  const [saveError, setSaveError] = useState('');
  const [query, setQuery] = useState('');
  const [chosen, setFilter] = useState<Filter>('All');
  const [shown, setShown] = useState(PAGE);

  const filters: Filter[] = ['All', ...ACTIVE_STATUSES, 'Closed'].filter(
    (name) => name !== 'Saved' || countFor(apps, 'Saved') > 0,
  ) as Filter[];
  const filter = filters.includes(chosen) ? chosen : 'All';
  const visible = filterApplications(apps, query, filter);

  const saveRow = async (app: Application) => {
    try {
      await save(app);
      setSaveError('');
    } catch (failure) {
      setSaveError(`Couldn't save the status: ${messageOf(failure)}`);
    }
  };

  return (
    <section className="section">
      <p className="card-title tracker-count">{`${apps.length} jobs`}</p>
      <input
        type="search"
        aria-label="Search company or title"
        placeholder="Search company or title"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setShown(PAGE);
        }}
      />
      <div className="row tracker-filters">
        {filters.map((name) => {
          const count = name === 'All' ? apps.length : countFor(apps, name);
          return (
            <button
              key={name}
              type="button"
              className={name === filter ? 'btn primary' : 'btn quiet'}
              aria-pressed={name === filter}
              onClick={() => {
                setFilter(name);
                setShown(PAGE);
              }}
            >
              {`${name} ${count}`}
            </button>
          );
        })}
      </div>
      {error && <p className="status bad">{error}</p>}
      {saveError && <p className="status bad">{saveError}</p>}
      <ul className="list tracker-list">
        {visible.slice(0, shown).map((app) => (
          <TrackerRow key={app.id} app={app} save={saveRow} />
        ))}
      </ul>
      {visible.length > shown && (
        <button type="button" className="btn quiet" onClick={() => setShown(shown + PAGE)}>
          {`Show ${Math.min(PAGE, visible.length - shown)} more`}
        </button>
      )}
      <CsvActions />
      <div className="row">
        <button
          type="button"
          className="btn quiet"
          onClick={() => void browser.tabs.create({ url: browser.runtime.getURL('/tracker.html') })}
        >
          Open full page
        </button>
      </div>
    </section>
  );
}
