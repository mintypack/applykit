import { useState } from 'react';
import { dropsApiKey, makeBackup, restoreBackup, validateBackup, type Backup } from '@/lib/backup';
import { getSettings } from '@/lib/storage/settings';
import { downloadFile } from '@/lib/tracker/download';
import { formatShortDate, todayIso } from '@/lib/tracker/status';
import { CsvActions } from './CsvActions';
import { messageOf } from '@/lib/errors';

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

// Parses the file as a backup; text that is not JSON is not a backup either
async function readFile(file: File): Promise<Backup> {
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error("This isn't an Applykit backup");
  }
  return validateBackup(data);
}

export function DataSection() {
  const [includeKey, setIncludeKey] = useState(false);
  const [pending, setPending] = useState<{ backup: Backup; dropsKey: boolean } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [done, setDone] = useState('');
  const [problem, setProblem] = useState('');

  const fail = (error: unknown) => setProblem(messageOf(error));

  const download = async () => {
    setProblem('');
    try {
      const backup = await makeBackup({ includeApiKey: includeKey });
      downloadFile(`applykit-backup-${todayIso()}.json`, 'application/json', JSON.stringify(backup));
    } catch (error) {
      fail(error);
    }
  };

  const choose = async (file: File) => {
    setPending(null);
    setDone('');
    setProblem('');
    try {
      const backup = await readFile(file);
      setPending({ backup, dropsKey: dropsApiKey(backup, await getSettings()) });
    } catch (error) {
      fail(error);
    }
  };

  const restore = async () => {
    if (!pending) return;
    setRestoring(true);
    setProblem('');
    try {
      const restored = await restoreBackup(pending.backup);
      setPending(null);
      setDone(`Restored ${count(restored.applications, 'job')} and ${count(restored.resumes, 'resume')}.`);
      location.reload();
    } catch (error) {
      fail(error);
    } finally {
      setRestoring(false);
    }
  };

  return (
    <section className="section">
      <h2>Data</h2>
      <CsvActions />

      <h3>Full backup</h3>
      <label className="row">
        <input type="checkbox" checked={includeKey} onChange={(e) => setIncludeKey(e.target.checked)} />
        Include API key
      </label>
      <div className="row">
        <button type="button" className="btn quiet" onClick={() => void download()}>
          Download backup
        </button>
      </div>

      <h3>Restore</h3>
      <div className="row">
        <label className="btn quiet">
          Restore from a backup file
          <input
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void choose(file);
            }}
          />
        </label>
      </div>
      {pending && (
        <div className="confirm">
          <p>{`This replaces your profile, resumes, jobs, memory and settings with the backup from ${formatShortDate(todayIso(new Date(pending.backup.exportedAt)))}. Replace?`}</p>
          {pending.dropsKey && (
            <>
              <p>{`Endpoint: ${pending.backup.settings.baseUrl}`}</p>
              <p>The API key will not be kept because the endpoint changed.</p>
            </>
          )}
          <div className="row">
            <button type="button" className="btn" disabled={restoring} onClick={() => void restore()}>
              Replace
            </button>
            <button type="button" className="btn quiet" disabled={restoring} onClick={() => setPending(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {done && <p className="status ok">{done}</p>}
      {problem && <p className="status bad">{problem}</p>}
    </section>
  );
}
