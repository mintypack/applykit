import { useState } from 'react';
import { downloadFile } from '@/lib/tracker/download';
import { applicationsToCsv, importSimplify, type ImportPlan } from '@/lib/tracker/simplify';
import { listApplications } from '@/lib/storage/applications';
import { todayIso } from '@/lib/tracker/status';

function summary(plan: ImportPlan): string[] {
  const counts = `Added ${plan.add.length}, updated ${plan.update.length}, unchanged ${plan.unchanged}`;
  const lines = [plan.skipped > 0 ? `${counts}, skipped ${plan.skipped}` : counts];
  if (plan.unknownStatuses.length > 0) lines.push(`Imported as Applied: ${plan.unknownStatuses.join(', ')}`);
  return lines;
}

export function CsvActions({ onImported }: { onImported?: (plan: ImportPlan) => void }) {
  const [lines, setLines] = useState<string[]>([]);
  const [problem, setProblem] = useState('');

  const importFile = async (file: File) => {
    setLines([]);
    setProblem('');
    try {
      const plan = await importSimplify(await file.text());
      setLines(summary(plan));
      onImported?.(plan);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };

  const exportCsv = async () => {
    setProblem('');
    try {
      downloadFile(`applykit-jobs-${todayIso()}.csv`, 'text/csv', applicationsToCsv(await listApplications()));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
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
      </div>
      {lines.map((line) => (
        <p key={line} className="status ok">
          {line}
        </p>
      ))}
      {problem && <p className="status bad">{problem}</p>}
    </div>
  );
}
