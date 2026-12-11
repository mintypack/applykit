import { useCallback, useEffect, useState } from 'react';
import { addResume, deleteResume, listResumes, setDefaultResume } from '@/lib/storage/resumes';
import type { Resume, ResumePdf } from '@/lib/types';

export function ResumesSection() {
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [texFile, setTexFile] = useState<File | null>(null);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => setResumes(await listResumes()), []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const reset = () => {
    setAdding(false);
    setName('');
    setPdfFile(null);
    setTexFile(null);
    setError('');
  };

  const add = async () => {
    try {
      let pdf: ResumePdf | undefined;
      if (pdfFile) pdf = { name: pdfFile.name, type: pdfFile.type, bytes: await pdfFile.arrayBuffer() };
      const tex = texFile ? await texFile.text() : undefined;
      await addResume({ name: name.trim(), pdf, tex });
      reset();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className="section">
      <h2>Resumes</h2>
      {resumes.length === 0 && <p className="meta">No resumes yet.</p>}
      {resumes.map((resume) => (
        <div className="card" key={resume.id}>
          <div className="card-title">
            {resume.name} {resume.isDefault && <span className="marker">Default</span>}
          </div>
          <div className="meta">{resume.pdfName ?? 'No PDF'}</div>
          <div className="row">
            {!resume.isDefault && (
              <button
                type="button"
                className="btn"
                onClick={() => void setDefaultResume(resume.id).then(refresh)}
              >
                Set default
              </button>
            )}
            <button
              type="button"
              className="btn quiet"
              onClick={() => void deleteResume(resume.id).then(refresh)}
            >
              Delete
            </button>
          </div>
        </div>
      ))}
      {adding ? (
        <div className="card">
          <label className="field">
            <span>Resume name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>PDF (optional)</span>
            <input type="file" accept="application/pdf" onChange={(e) => setPdfFile(e.target.files?.[0] ?? null)} />
          </label>
          <label className="field">
            <span>.tex source (optional)</span>
            <input type="file" accept=".tex" onChange={(e) => setTexFile(e.target.files?.[0] ?? null)} />
          </label>
          {error && <p className="status bad">{error}</p>}
          <div className="row">
            <button type="button" className="btn" disabled={name.trim() === ''} onClick={() => void add()}>
              Save resume
            </button>
            <button type="button" className="btn quiet" onClick={reset}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="row">
          <button type="button" className="btn" onClick={() => setAdding(true)}>
            Add resume
          </button>
        </div>
      )}
    </section>
  );
}
