import { useState } from 'react';
import { downloadFile } from '@/lib/tracker/download';
import { applicationsToCsv, importSimplify, planEdits, type EditChange, type EditPlan, type ImportPlan } from '@/lib/tracker/simplify';
import { listApplications, saveApplications } from '@/lib/storage/applications';
import { todayIso } from '@/lib/tracker/status';
import { messageOf } from '@/lib/errors';

function summary(plan: ImportPlan): string[] {
  const counts = `Added ${plan.add.length}, updated ${plan.update.length}, unchanged ${plan.unchanged}`;
  const lines = [plan.skipped > 0 ? `${counts}, skipped ${plan.skipped}` : counts];
  if (plan.unknownStatuses.length > 0) lines.push(`Imported as Applied: ${plan.unknownStatuses.join(', ')}`);
  return lines;
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

// One line per kind of change, such as "Applied to Ghosted: 12"
function changeTotals(changes: EditChange[]): string[] {
  const totals = new Map<string, number>();
  const add = (label: string) => totals.set(label, (totals.get(label) ?? 0) + 1);
  for (const { before, after } of changes) {
    if (before.status !== after.status) add(`${before.status} to ${after.status}`);
    if (before.notes !== after.notes) add(after.notes === '' ? 'Notes cleared' : 'Notes changed');
  }
  return [...totals].map(([label, total]) => `${label}: ${total}`);
}

function ChangeRow({ change: { before, after } }: { change: EditChange }) {
  return (
    <li>
      <div>
        {`${before.title}, ${before.company}`}
        {before.status !== after.status && <small>{`${before.status} to ${after.status}, dated ${after.statusDate}`}</small>}
        {before.notes !== after.notes && (
          <>
            <small>{`Notes before: ${before.notes || 'none'}`}</small>
            <small>{`Notes after: ${after.notes || 'none'}`}</small>
          </>
        )}
      </div>
    </li>
  );
}

interface EditPreviewProps {
  plan: EditPlan;
  saving: boolean;
  onApply: () => void;
  onCancel: () => void;
}

function EditPreview({ plan, saving, onApply, onCancel }: EditPreviewProps) {
  const { changes, unchanged, unmatched, unknownStatuses } = plan;
  return (
    <div className="confirm" role="region" aria-label="Preview of edited CSV">
      {changes.length === 0 && <p>Nothing to change</p>}
      {changeTotals(changes).map((line) => (
        <p key={line}>{line}</p>
      ))}
      <p className="meta">{`${count(unchanged, 'job')} unchanged`}</p>
      {unmatched > 0 && <p className="status check">{`${count(unmatched, 'row')} matched no job and will be ignored`}</p>}
      {unknownStatuses.length > 0 && <p className="status check">{`Unknown statuses ignored: ${unknownStatuses.join(', ')}`}</p>}
      {changes.length > 0 && (
        <>
          <p className="meta">The file wins: a job you changed after exporting goes back to what the file says.</p>
          <ul className="list edit-changes">
            {changes.map((change) => (
              <ChangeRow key={change.before.id} change={change} />
            ))}
          </ul>
        </>
      )}
      <div className="row">
        {changes.length > 0 && (
          <button type="button" className="btn" disabled={saving} onClick={onApply}>
            {`Apply ${count(changes.length, 'change')}`}
          </button>
        )}
        <button type="button" className="btn quiet" disabled={saving} onClick={onCancel}>
          {changes.length > 0 ? 'Cancel' : 'Close'}
        </button>
      </div>
    </div>
  );
}

export function CsvActions() {
  const [lines, setLines] = useState<string[]>([]);
  const [problem, setProblem] = useState('');
  const [edited, setEdited] = useState<{ text: string; plan: EditPlan } | null>(null);
  const [saving, setSaving] = useState(false);

  const importFile = async (file: File) => {
    setEdited(null);
    setLines([]);
    setProblem('');
    try {
      const plan = await importSimplify(await file.text());
      setLines(summary(plan));
    } catch (error) {
      setProblem(messageOf(error));
    }
  };

  const previewEdits = async (file: File) => {
    setEdited(null);
    setLines([]);
    setProblem('');
    try {
      const text = await file.text();
      setEdited({ text, plan: planEdits(text, await listApplications()) });
    } catch (error) {
      setProblem(messageOf(error));
    }
  };

  // Plans again from the stored jobs, so nothing is saved that the preview did not show
  const applyEdits = async () => {
    if (!edited) return;
    setSaving(true);
    setProblem('');
    try {
      const plan = planEdits(edited.text, await listApplications());
      if (JSON.stringify(plan) !== JSON.stringify(edited.plan)) {
        setEdited({ text: edited.text, plan });
        setProblem('Your jobs changed since this preview. Check it again.');
        return;
      }
      await saveApplications(plan.changes.map((change) => change.after));
      setEdited(null);
      setLines([`Updated ${count(plan.changes.length, 'job')}`]);
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setSaving(false);
    }
  };

  const exportCsv = async () => {
    setProblem('');
    try {
      downloadFile(`applykit-jobs-${todayIso()}.csv`, 'text/csv', applicationsToCsv(await listApplications()));
    } catch (error) {
      setProblem(messageOf(error));
    }
  };

  return (
    <div className="stack">
      <div className="row">
        <label className="btn quiet">
          Import Simplify CSV
          <input
            type="file"
            accept=".csv,text/csv"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void importFile(file);
            }}
          />
        </label>
        <button type="button" className="btn quiet" onClick={() => void exportCsv()}>
          Export CSV
        </button>
        <label className="btn quiet">
          Import edited CSV
          <input
            type="file"
            accept=".csv,text/csv"
            hidden
            disabled={saving}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void previewEdits(file);
            }}
          />
        </label>
      </div>
      {edited && (
        <EditPreview
          plan={edited.plan}
          saving={saving}
          onApply={() => void applyEdits()}
          onCancel={() => {
            setEdited(null);
            setProblem('');
          }}
        />
      )}
      {lines.map((line) => (
        <p key={line} className="status ok">
          {line}
        </p>
      ))}
      {problem && <p className="status bad">{problem}</p>}
    </div>
  );
}
