import { useEffect, useRef, useState } from 'react';
import { detex } from '@/lib/profile/detex';
import { DRAFT_LIMIT, getMaster, saveMaster } from '@/lib/storage/master';
import { getDefaultResume } from '@/lib/storage/resumes';

const SAVE_DELAY_MS = 800;

export function MasterSection() {
  const [text, setText] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unsaved = useRef<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void getMaster().then((master) => {
      setText(master.text);
      setLoaded(true);
    });
    // Write a pending edit when the panel closes before the timer fires
    return () => {
      if (timer.current) clearTimeout(timer.current);
      if (unsaved.current !== null) void saveMaster(unsaved.current);
    };
  }, []);

  const persist = async (value: string) => {
    unsaved.current = null;
    try {
      await saveMaster(value);
      setFailure('');
      setSaved(true);
    } catch (error) {
      setSaved(false);
      setFailure(`Could not save: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  // Replaces the text and drops any pending typed edit so it cannot overwrite the replacement
  const replaceText = (value: string) => {
    if (timer.current) clearTimeout(timer.current);
    unsaved.current = null;
    setText(value);
    void persist(value);
  };

  const edit = (value: string) => {
    setText(value);
    setSaved(false);
    unsaved.current = value;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void persist(value), SAVE_DELAY_MS);
  };

  const startFromTex = async () => {
    const tex = (await getDefaultResume())?.tex;
    if (tex) {
      replaceText(detex(tex));
    } else {
      fileInput.current?.click();
    }
  };

  const importFile = async (file: File) => {
    replaceText(detex(await file.text()));
  };

  const exportMarkdown = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'master.md';
    link.click();
    URL.revokeObjectURL(url);
  };

  if (!loaded) return null;

  return (
    <section className="section">
      <h2>Master</h2>
      <p className="meta">Everything about you in one place. Drafts and tailoring read from this.</p>
      <label className="field">
        <span>Master</span>
        <textarea rows={16} value={text} onChange={(e) => edit(e.target.value)} />
      </label>
      <p className="meta">{text.length} characters</p>
      {text.length > DRAFT_LIMIT && <p className="status bad">Drafts read the first {DRAFT_LIMIT.toLocaleString('en-US')} characters</p>}
      {failure && (
        <p className="status bad" role="alert">
          {failure}
        </p>
      )}
      {saved && (
        <p className="status" role="status">
          Saved
        </p>
      )}
      <div className="row">
        {text === '' && (
          <button type="button" className="btn" onClick={() => void startFromTex()}>
            Start from a .tex file
          </button>
        )}
        <button type="button" className="btn quiet" onClick={exportMarkdown}>
          Export as .md
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".tex"
          hidden
          data-testid="master-tex-file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void importFile(file);
          }}
        />
      </div>
    </section>
  );
}
