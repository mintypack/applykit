import { useState, type ReactNode } from 'react';
import { STATUSES, formatShortDate, setStatus, statusClass } from '@/lib/tracker/status';
import type { Application, Status } from '@/lib/types';

const CONFIRM = "Delete this job? This can't be undone.";

interface CardDrawerProps {
  app: Application;
  onSave: (app: Application) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

function datesLine(app: Application): string {
  if (app.appliedDate === null) return `${app.status} ${formatShortDate(app.statusDate)}`;
  const applied = `Applied ${formatShortDate(app.appliedDate)}`;
  return app.appliedDate === app.statusDate ? applied : `${applied}, moved ${formatShortDate(app.statusDate)}`;
}

function OpenLink({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noreferrer">
      Open
    </a>
  );
}

export function CardDrawer({ app, onSave, onDelete, onClose }: CardDrawerProps) {
  const [notes, setNotes] = useState(app.notes);
  const [answersOpen, setAnswersOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const subtitle = app.location ? `${app.company}, ${app.location}` : app.company;
  const resume = app.resume && `${app.resume.name}${app.resume.score === null ? '' : ` ${app.resume.score}%`}`;
  const details: [string, ReactNode][] = [
    ['Job type', app.jobType],
    ['Source', app.source],
    ['Posting', app.postingUrl && <OpenLink url={app.postingUrl} />],
    ['Application', app.applicationUrl && <OpenLink url={app.applicationUrl} />],
    ['Resume sent', resume],
  ];

  return (
    <aside className="drawer" aria-label="Job details">
      <div className="drawer-top">
        <span className="meta">{subtitle}</span>
        <button type="button" className="btn quiet" onClick={onClose}>
          Close
        </button>
      </div>
      <h2 className="drawer-title">{app.title}</h2>
      <div className="row">
        <select
          aria-label="Status"
          className={`drawer-status ${statusClass(app.status)}`}
          value={app.status}
          onChange={(e) => onSave(setStatus({ ...app, notes }, e.target.value as Status))}
        >
          {STATUSES.map((status) => (
            <option key={status} value={status}>
              {status}
            </option>
          ))}
        </select>
        <span className="meta">{datesLine(app)}</span>
      </div>

      <section className="drawer-section">
        <h3>History</h3>
        <ul className="drawer-history">
          {[...app.history].reverse().map((change, index) => (
            <li key={index}>
              <span className={statusClass(change.status)}>{change.status}</span>
              {` ${formatShortDate(change.date)}`}
            </li>
          ))}
        </ul>
      </section>

      <section className="drawer-section">
        <h3>Notes</h3>
        <textarea
          aria-label="Notes"
          rows={4}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => {
            if (notes !== app.notes) onSave({ ...app, notes });
          }}
        />
      </section>

      <section className="drawer-section">
        <h3>Details</h3>
        <dl className="drawer-details">
          {details
            .filter(([, value]) => Boolean(value))
            .map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
        </dl>
      </section>

      {app.answers.length > 0 && (
        <section className="drawer-section">
          <h3>Answers you gave</h3>
          <button
            type="button"
            className="btn quiet"
            aria-expanded={answersOpen}
            onClick={() => setAnswersOpen(!answersOpen)}
          >
            {`${app.answers.length} saved, view`}
          </button>
          {answersOpen && (
            <dl className="drawer-answers">
              {app.answers.map((given, index) => (
                <div key={index}>
                  <dt>{given.question}</dt>
                  <dd>{given.answer}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      )}

      <section className="drawer-section">
        {confirming ? (
          <div className="confirm">
            <p>{CONFIRM}</p>
            <div className="row">
              <button type="button" className="btn" onClick={() => onDelete(app.id)}>
                Delete
              </button>
              <button type="button" className="btn quiet" onClick={() => setConfirming(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="row">
            <button type="button" className="btn quiet" onClick={() => setConfirming(true)}>
              Delete
            </button>
          </div>
        )}
      </section>
    </aside>
  );
}
