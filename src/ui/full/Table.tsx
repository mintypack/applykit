import { useState } from 'react';
import { STATUSES, formatShortDate, statusClass } from '@/lib/tracker/status';
import type { Application, Status } from '@/lib/types';

export type SortColumn = 'role' | 'company' | 'location' | 'status' | 'score' | 'applied' | 'updated';
type Direction = 'asc' | 'desc';

const COLUMNS: { id: SortColumn; label: string; caption: string }[] = [
  { id: 'role', label: 'Role', caption: 'role' },
  { id: 'company', label: 'Company', caption: 'company' },
  { id: 'location', label: 'Location', caption: 'location' },
  { id: 'status', label: 'Status', caption: 'status' },
  { id: 'score', label: 'Score', caption: 'score' },
  { id: 'applied', label: 'Applied', caption: 'applied date' },
  { id: 'updated', label: 'Updated', caption: 'updated date' },
];

function sortValue(app: Application, column: SortColumn): string | number | null {
  switch (column) {
    case 'role':
      return app.title.toLowerCase() || null;
    case 'company':
      return app.company.toLowerCase() || null;
    case 'location':
      return app.location.toLowerCase() || null;
    case 'status':
      return STATUSES.indexOf(app.status);
    case 'score':
      return app.resume?.score ?? null;
    case 'applied':
      return app.appliedDate || null;
    case 'updated':
      return app.statusDate || null;
  }
}

function compareValues(a: string | number, b: string | number): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b));
}

// Sorts a copy; null and empty values go last in both directions
export function sortApplications(apps: Application[], column: SortColumn, direction: Direction): Application[] {
  const sign = direction === 'asc' ? 1 : -1;
  return [...apps].sort((a, b) => {
    const left = sortValue(a, column);
    const right = sortValue(b, column);
    if (left === null && right === null) return 0;
    if (left === null) return 1;
    if (right === null) return -1;
    return sign * compareValues(left, right);
  });
}

interface TableProps {
  apps: Application[];
  onOpen: (id: string) => void;
  onMoveMany: (apps: Application[], status: Status) => void;
}

export function Table({ apps, onOpen, onMoveMany }: TableProps) {
  const [column, setColumn] = useState<SortColumn>('applied');
  const [direction, setDirection] = useState<Direction>('desc');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const rows = sortApplications(apps, column, direction);
  const chosen = rows.filter((app) => selected.has(app.id));
  const allChosen = rows.length > 0 && chosen.length === rows.length;
  const caption = COLUMNS.find((entry) => entry.id === column)?.caption ?? column;

  const sortBy = (next: SortColumn) => {
    if (next === column) {
      setDirection(direction === 'asc' ? 'desc' : 'asc');
    } else {
      setColumn(next);
      setDirection('asc');
    }
  };

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
  };

  const toggleAll = () => setSelected(allChosen ? new Set() : new Set(rows.map((app) => app.id)));

  const move = (status: Status) => {
    onMoveMany(chosen, status);
    setSelected(new Set());
  };

  return (
    <div className="table-wrap">
      {chosen.length > 0 && (
        <div className="table-bar">
          <span>{`${chosen.length} selected`}</span>
          <select
            aria-label="Move to"
            value=""
            onChange={(e) => {
              if (e.target.value) move(e.target.value as Status);
            }}
          >
            <option value="">Move to</option>
            {STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </div>
      )}
      <table className="jobs-table">
        <caption>{`Sorted by ${caption}`}</caption>
        <thead>
          <tr>
            <th>
              <input type="checkbox" aria-label="Select all" checked={allChosen} onChange={toggleAll} />
            </th>
            {COLUMNS.map((entry) => (
              <th
                key={entry.id}
                aria-sort={entry.id === column ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}
              >
                <button type="button" onClick={() => sortBy(entry.id)}>
                  {entry.label}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((app) => (
            <tr key={app.id} onClick={() => onOpen(app.id)}>
              <td onClick={(e) => e.stopPropagation()}>
                <input
                  type="checkbox"
                  aria-label={`Select ${app.title}`}
                  checked={selected.has(app.id)}
                  onChange={() => toggle(app.id)}
                />
              </td>
              <td>{app.title}</td>
              <td>{app.company}</td>
              <td>{app.location}</td>
              <td className={statusClass(app.status)}>{app.status}</td>
              <td>{app.resume?.score == null ? '' : `${app.resume.score}%`}</td>
              <td>{app.appliedDate ? formatShortDate(app.appliedDate) : ''}</td>
              <td>{formatShortDate(app.statusDate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
