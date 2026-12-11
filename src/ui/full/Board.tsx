import { useState, type DragEvent } from 'react';
import { ACTIVE_STATUSES, CLOSED_STATUSES, formatShortDate, statusClass } from '@/lib/tracker/status';
import type { Application, Status } from '@/lib/types';

const LIMIT = 50;
const EMPTY_SAVED = 'Save a posting from the side panel to keep it here until you apply.';
const CLOSED_HINT = 'Drop a card here to close it. Click a group to list it.';

interface BoardProps {
  apps: Application[];
  onMove: (app: Application, status: Status) => void;
  onOpen: (id: string) => void;
}

// Handlers that make an element accept a dragged card and move it to the status
function dropTarget(status: Status, apps: Application[], onMove: BoardProps['onMove']) {
  return {
    onDragOver: (e: DragEvent) => e.preventDefault(),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const id = e.dataTransfer.getData('text/plain');
      const app = apps.find((entry) => entry.id === id);
      if (app && app.status !== status) onMove(app, status);
    },
  };
}

function Card({ app, onOpen }: { app: Application; onOpen: (id: string) => void }) {
  const subtitle = app.location ? `${app.company}, ${app.location}` : app.company;
  const score = app.resume?.score ?? null;
  return (
    <li>
      <button
        type="button"
        draggable
        className={`board-card ${statusClass(app.status)}`}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', app.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onClick={() => onOpen(app.id)}
      >
        <span className="board-card-title">{app.title}</span>
        <span className="meta">{subtitle}</span>
        <span className="board-card-foot">
          <span className="board-card-source">{app.source}</span>
          {score !== null && <span className="board-card-score">{`${score}%`}</span>}
          <span>{formatShortDate(app.statusDate)}</span>
        </span>
      </button>
    </li>
  );
}

// The first LIMIT cards, then a button that shows the rest
function CardList({ apps, onOpen }: { apps: Application[]; onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? apps : apps.slice(0, LIMIT);
  return (
    <>
      <ul className="board-cards">
        {shown.map((app) => (
          <Card key={app.id} app={app} onOpen={onOpen} />
        ))}
      </ul>
      {shown.length < apps.length && (
        <button type="button" className="board-more" onClick={() => setAll(true)}>
          {`${apps.length - shown.length} more, newest first`}
        </button>
      )}
    </>
  );
}

interface ClosedGroupProps {
  status: Status;
  apps: Application[];
  onOpen: (id: string) => void;
  target: ReturnType<typeof dropTarget>;
}

// A closed status that lists its cards in place when clicked
function ClosedGroup({ status, apps, onOpen, target }: ClosedGroupProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="closed-group" {...target}>
      <button type="button" className="closed-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={statusClass(status)}>{status}</span> <b>{apps.length}</b>
      </button>
      {open && <CardList apps={apps} onOpen={onOpen} />}
    </div>
  );
}

export function Board({ apps, onMove, onOpen }: BoardProps) {
  const inStatus = (status: Status) => apps.filter((app) => app.status === status);
  const closedCount = apps.filter((app) => (CLOSED_STATUSES as readonly Status[]).includes(app.status)).length;
  return (
    <div className="board">
      {ACTIVE_STATUSES.map((status) => {
        const cards = inStatus(status);
        return (
          <section key={status} className="board-col" aria-label={status} {...dropTarget(status, apps, onMove)}>
            <h2 className="board-head">
              <span>{status}</span> <span className="board-count">{cards.length}</span>
            </h2>
            {status === 'Saved' && cards.length === 0 && <p className="board-empty">{EMPTY_SAVED}</p>}
            <CardList apps={cards} onOpen={onOpen} />
          </section>
        );
      })}
      <section className="board-col board-closed" aria-label="Closed">
        <h2 className="board-head">
          <span>Closed</span> <span className="board-count">{closedCount}</span>
        </h2>
        {CLOSED_STATUSES.map((status) => (
          <ClosedGroup
            key={status}
            status={status}
            apps={inStatus(status)}
            onOpen={onOpen}
            target={dropTarget(status, apps, onMove)}
          />
        ))}
        <p className="board-hint">{CLOSED_HINT}</p>
      </section>
    </div>
  );
}
