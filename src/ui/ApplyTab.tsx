import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { send } from '@/lib/messaging';
import { listResumes } from '@/lib/storage/resumes';
import type { AutofillReport, Resume } from '@/lib/types';
import { Remembered } from './Remembered';

interface PageInfo {
  tabId: number;
  title: string;
  host: string;
}

function toPageInfo(tab: { id?: number; title?: string; url?: string } | undefined): PageInfo | null {
  if (tab?.id === undefined) return null;
  let host = '';
  try {
    host = new URL(tab.url ?? '').host;
  } catch {
    // Pages without a valid URL show no host
  }
  return { tabId: tab.id, title: tab.title ?? '', host };
}

async function activePage(): Promise<PageInfo | null> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return toPageInfo(tab);
}

function reportKey(tabId: number): string {
  return `report:${tabId}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function ApplyTab() {
  const [page, setPage] = useState<PageInfo | null>(null);
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [resumeId, setResumeId] = useState<string>('');
  const [report, setReport] = useState<AutofillReport | null>(null);
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const tabId = page?.tabId;

  useEffect(() => {
    let alive = true;
    let activeId: number | undefined;
    const refresh = () =>
      void activePage().then((info) => {
        if (!alive) return;
        activeId = info?.tabId;
        setPage(info);
      });
    refresh();
    browser.tabs.onActivated.addListener(refresh);
    const onUpdated = (updatedId: number, change: { title?: string; url?: string }) => {
      if (updatedId === activeId && (change.title !== undefined || change.url !== undefined)) refresh();
    };
    browser.tabs.onUpdated.addListener(onUpdated);
    return () => {
      alive = false;
      browser.tabs.onActivated.removeListener(refresh);
      browser.tabs.onUpdated.removeListener(onUpdated);
    };
  }, []);

  useEffect(() => {
    void listResumes().then((all) => {
      setResumes(all);
      setResumeId((current) => current || (all.find((r) => r.isDefault) ?? all[0])?.id || '');
    });
  }, []);

  useEffect(() => {
    if (tabId === undefined) return;
    let alive = true;
    const key = reportKey(tabId);
    setReport(null);
    setProblem(null);
    void browser.storage.session.get(key).then((stored) => {
      if (alive) setReport((stored[key] as AutofillReport | undefined) ?? null);
    });
    const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      const change = changes[key];
      if (area === 'session' && change) setReport((change.newValue as AutofillReport | undefined) ?? null);
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(onChanged);
    };
  }, [tabId]);

  const autofill = async () => {
    if (tabId === undefined) return;
    setRunning(true);
    setProblem(null);
    try {
      setReport(await send('autofill:run', { tabId, resumeId: resumeId || null }));
    } catch (error) {
      setProblem(`Couldn't autofill this page: ${messageOf(error)}`);
    } finally {
      setRunning(false);
    }
  };

  const show = async (frameId: number, id: string) => {
    if (tabId === undefined) return;
    try {
      await send('autofill:show', { tabId, frameId, id });
    } catch (error) {
      setProblem(`Couldn't show that field: ${messageOf(error)}`);
    }
  };

  if (!page) return <p className="placeholder">Open an application page to autofill it.</p>;

  return (
    <div className="stack">
      <section className="section">
        <div className="page">
          <span className="meta">{page.host}</span>
          <span className="card-title">{page.title}</span>
        </div>
        {resumes.length === 0 ? (
          <p className="meta">No resumes yet. Add one in Profile.</p>
        ) : (
          <div className="field">
            <label htmlFor="apply-resume">Applying with</label>
            <select id="apply-resume" value={resumeId} onChange={(e) => setResumeId(e.target.value)}>
              {resumes.map((resume) => (
                <option key={resume.id} value={resume.id}>
                  {resume.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="row">
          <button type="button" className="btn primary" disabled={running} onClick={() => void autofill()}>
            {running ? 'Filling...' : 'Autofill this page'}
          </button>
        </div>
      </section>

      {problem && <p className="status bad">{problem}</p>}

      <Remembered />

      {report && (
        <>
          <section className="section">
            <p className="tally">
              <span className="ok">
                <b>{report.filled.length}</b> filled
              </span>
              <span className="warn">
                <b>{report.toCheck.length}</b> to check
              </span>
              <span className="quiet">
                <b>{report.questions.length}</b> questions
              </span>
            </p>
            {report.errors.map((error) => (
              <p key={`${error.message}|${error.hint ?? ''}`} className="status bad">
                {error.message}
                {error.hint && <small>{error.hint}</small>}
              </p>
            ))}
          </section>

          {report.toCheck.length > 0 && (
            <section className="section">
              <h2>To check</h2>
              <ul className="list">
                {report.toCheck.map((item) => (
                  <li key={`${item.frameId}:${item.id}:${item.label}`}>
                    <div>
                      {item.label}
                      <small>{item.reason}</small>
                    </div>
                    {item.id !== '' && (
                      <button type="button" className="btn quiet" onClick={() => void show(item.frameId, item.id)}>
                        Show
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {report.questions.length > 0 && (
            <section className="section">
              <h2>Questions</h2>
              <ul className="list">
                {report.questions.map((item) => (
                  <li key={`${item.frameId}:${item.id}`}>
                    <div>
                      {item.label}
                      <small>Drafting comes in a later version</small>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
