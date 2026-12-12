import { useCallback, useEffect, useState } from 'react';
import { ensureResumeText, resumeText, wordCount } from '@/lib/resume/text';
import { addResume, deleteResume, listResumes, setDefaultResume } from '@/lib/storage/resumes';
import type { Resume, ResumePdf } from '@/lib/types';
import { messageOf } from '@/lib/errors';

const NO_TEXT = 'No text found in this PDF. Scoring needs a text PDF or the .tex.';

function textSummary(text: string): string {
  if (text === '') return NO_TEXT;
  const count = wordCount(text);
  return `${count} ${count === 1 ? 'word' : 'words'}`;
}

export function ResumesSection() {
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [texFile, setTexFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [readErrors, setReadErrors] = useState<Record<string, string>>({});

  // Resumes without stored text get it extracted, and their card updates when it arrives or shows why it failed
  const refresh = useCallback(async () => {
    const list = await listResumes();
    setResumes(list);
    setReadErrors({});
    for (const resume of list) {
      if (resume.text !== undefined) continue;
      ensureResumeText(resume).then(
        (text) => setResumes((current) => current.map((r) => (r.id === resume.id ? { ...r, text } : r))),
        (e: unknown) => setReadErrors((current) => ({ ...current, [resume.id]: `Couldn't read this resume: ${messageOf(e)}` })),
      );
    }
  }, []);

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
    setSaving(true);
    try {
      let pdf: ResumePdf | undefined;
      if (pdfFile) pdf = { name: pdfFile.name, type: pdfFile.type, bytes: await pdfFile.arrayBuffer() };
      const tex = texFile ? await texFile.text() : undefined;
      // A failed read leaves the text unset, so the card retries it and shows the problem
      const text = await resumeText({ pdf: pdf?.bytes ?? null, tex: tex ?? null }).catch(() => undefined);
      await addResume({ name: name.trim(), pdf, tex, text });
      reset();
      await refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setSaving(false);
    }
  };

  const makeDefault = async (id: string) => {
    setStatus('');
    try {
      await setDefaultResume(id);
    } catch (e) {
      setStatus(`Couldn't set the default: ${messageOf(e)}`);
    }
    await refresh();
  };

  const remove = async (id: string) => {
    setConfirmingId(null);
    setStatus('');
    try {
      await deleteResume(id);
    } catch (e) {
      setStatus(`Couldn't delete the resume: ${messageOf(e)}`);
    }
    await refresh();
  };

  return (
    <section className="section">
      <h2>Resumes</h2>
      {resumes.length === 0 && <p className="meta">No resumes yet.</p>}
      {status && <p className="status bad">{status}</p>}
      {resumes.map((resume) => (
        <div className="card" key={resume.id}>
          <div className="card-title">
            {resume.name} {resume.isDefault && <span className="marker">Default</span>}
          </div>
          <div className="meta">{resume.pdfName ?? 'No PDF'}</div>
          {resume.text !== undefined && <div className="meta">{textSummary(resume.text)}</div>}
          {readErrors[resume.id] && <p className="status bad">{readErrors[resume.id]}</p>}
          {confirmingId === resume.id ? (
            <div className="confirm">
              <p>Delete this resume? This can't be undone.</p>
              <div className="row">
                <button type="button" className="btn" onClick={() => void remove(resume.id)}>
                  Delete
                </button>
                <button type="button" className="btn quiet" onClick={() => setConfirmingId(null)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="row">
              {!resume.isDefault && (
                <button type="button" className="btn" onClick={() => void makeDefault(resume.id)}>
                  Set default
                </button>
              )}
              <button type="button" className="btn quiet" onClick={() => setConfirmingId(resume.id)}>
                Delete
              </button>
            </div>
          )}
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
            <button type="button" className="btn" disabled={saving || name.trim() === ''} onClick={() => void add()}>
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
