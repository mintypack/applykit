import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { send } from '@/lib/messaging';
import { listResumes } from '@/lib/storage/resumes';
import { jobKey, onJobBoard } from '@/lib/tracker/identity';
import type { AutofillReport, Keywords, MatchScore, Posting, Resume } from '@/lib/types';
import { AnswerCards } from './AnswerCards';
import { JobSection } from './JobSection';
import { MatchSection } from './MatchSection';
import { Remembered } from './Remembered';

interface PageInfo {
  tabId: number;
  title: string;
  url: string;
  host: string;
  openerTabId: number | undefined;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

function toPageInfo(tab: { id?: number; title?: string; url?: string; openerTabId?: number } | undefined): PageInfo | null {
  if (tab?.id === undefined) return null;
  const url = tab.url ?? '';
  let host = '';
  try {
    host = new URL(url).host;
  } catch {
    // Pages without a valid URL show no host
  }
  return { tabId: tab.id, title: tab.title ?? '', url, host, openerTabId: tab.openerTabId };
}

async function activePage(): Promise<PageInfo | null> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return toPageInfo(tab);
}

function reportKey(tabId: number): string {
  return `report:${tabId}`;
}

function postingKey(tabId: number): string {
  return `posting:${tabId}`;
}

const CAPTURE_DELAY_MS = 1000;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function ApplyTab() {
  const [page, setPage] = useState<PageInfo | null>(null);
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [allResumes, setAllResumes] = useState<Resume[]>([]);
  const [hasAnyResume, setHasAnyResume] = useState(false);
  const [resumeId, setResumeId] = useState<string>('');
  const [report, setReport] = useState<AutofillReport | null>(null);
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [posting, setPosting] = useState<Posting | null>(null);
  const [openerPosting, setOpenerPosting] = useState<Posting | null>(null);
  const [pasted, setPasted] = useState('');
  const [ownerPostingAt, setOwnerPostingAt] = useState<number | null>(null);
  const [keywords, setKeywords] = useState<Keywords | null>(null);
  const [scores, setScores] = useState<Record<string, MatchScore | null>>({});
  const touched = useRef(false);
  const tabId = page?.tabId;
  const openerTabId = page?.openerTabId;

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
      const withPdf = all.filter((r) => r.pdfName !== null);
      setAllResumes(all);
      setHasAnyResume(all.length > 0);
      setResumes(withPdf);
      setResumeId((current) => current || (withPdf.find((r) => r.isDefault) ?? withPdf[0])?.id || '');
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

  useEffect(() => {
    if (tabId === undefined) return;
    let alive = true;
    const key = postingKey(tabId);
    setPosting(null);
    setOwnerPostingAt(null);
    setPasted('');
    void browser.storage.session.get(key).then((stored) => {
      if (alive) setPosting((stored[key] as Posting | undefined) ?? null);
    });
    const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      const change = changes[key];
      if (area === 'session' && change) setPosting((change.newValue as Posting | undefined) ?? null);
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(onChanged);
    };
  }, [tabId]);

  useEffect(() => {
    setOpenerPosting(null);
    if (openerTabId === undefined) return;
    let alive = true;
    const key = postingKey(openerTabId);
    void browser.storage.session.get(key).then((stored) => {
      if (alive) setOpenerPosting((stored[key] as Posting | undefined) ?? null);
    });
    return () => {
      alive = false;
    };
  }, [openerTabId]);

  const postingUrl = posting?.url;
  const postingText = posting?.text;
  useEffect(() => {
    touched.current = false;
  }, [postingUrl, postingText]);

  useEffect(() => {
    setKeywords(null);
    setScores({});
  }, [tabId, postingUrl, postingText]);

  const preselect = useCallback((id: string) => {
    if (!touched.current) setResumeId(id);
  }, []);

  // Asks for a capture once the tab settles after a load or a URL change
  useEffect(() => {
    if (tabId === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onUpdated = (updatedId: number, change: { status?: string; url?: string }) => {
      if (updatedId !== tabId || (change.status !== 'complete' && change.url === undefined)) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        send('posting:capture', { tabId, force: false }).catch(() => {
          // A page the extension cannot read has no posting to capture
        });
      }, CAPTURE_DELAY_MS);
    };
    browser.tabs.onUpdated.addListener(onUpdated);
    return () => {
      clearTimeout(timer);
      browser.tabs.onUpdated.removeListener(onUpdated);
    };
  }, [tabId]);

  const usePage = async () => {
    if (tabId === undefined) return;
    setProblem(null);
    try {
      const captured = await send('posting:capture', { tabId, force: true });
      if (captured) setOwnerPostingAt(captured.at);
    } catch (error) {
      setProblem(`Couldn't read this page: ${messageOf(error)}`);
    }
  };

  const savePasted = async () => {
    if (tabId === undefined) return;
    setProblem(null);
    try {
      const saved = await send('posting:paste', { tabId, text: pasted });
      setOwnerPostingAt(saved.at);
      setPasted('');
    } catch (error) {
      setProblem(`Couldn't save the posting: ${messageOf(error)}`);
    }
  };

  const copyFromOpener = async () => {
    if (tabId === undefined || !openerPosting) return;
    await browser.storage.session.set({ [postingKey(tabId)]: openerPosting });
    setOwnerPostingAt(openerPosting.at);
  };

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
          <p className="meta">{hasAnyResume ? 'None of your resumes has a PDF yet. Add one in Profile.' : 'No resumes yet. Add one in Profile.'}</p>
        ) : (
          <div className="field">
            <label htmlFor="apply-resume">Applying with</label>
            <select id="apply-resume" value={resumeId} onChange={(e) => {
                touched.current = true;
                setResumeId(e.target.value);
              }}>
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

      <section className="section">
        <p className="meta">
          {posting ? `Posting: ${posting.title} (${hostOf(posting.url)})` : 'No posting yet. Open the job description, then use this page.'}
        </p>
        {!posting && openerPosting && (
          <div className="row">
            <button type="button" className="btn" onClick={() => void copyFromOpener()}>
              {`Use the posting from the tab you came from: ${openerPosting.title}`}
            </button>
          </div>
        )}
        <div className="row">
          <button type="button" className="btn" onClick={() => void usePage()}>
            Use this page as the posting
          </button>
        </div>
        <div className="field">
          <label htmlFor="apply-paste">Paste the posting</label>
          <textarea id="apply-paste" rows={4} value={pasted} onChange={(e) => setPasted(e.target.value)} />
        </div>
        <div className="row">
          <button type="button" className="btn" disabled={pasted.trim() === ''} onClick={() => void savePasted()}>
            Save pasted posting
          </button>
        </div>
      </section>

      {posting && tabId !== undefined && (
        <MatchSection
          tabId={tabId}
          posting={posting}
          auto={onJobBoard(posting.url) || ownerPostingAt === posting.at}
          resumes={allResumes}
          selectedId={resumeId}
          onBest={preselect}
          onKeywords={setKeywords}
          onScores={setScores}
        />
      )}

      {tabId !== undefined && (
        <JobSection
          key={`${tabId}:${jobKey(page.url) ?? page.url}`}
          tabId={tabId}
          tabUrl={page.url}
          posting={posting}
          keywords={keywords}
          resume={resumes.find((r) => r.id === resumeId) ?? null}
          score={scores[resumeId] ?? null}
        />
      )}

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
                      {item.label || 'Unlabelled field'}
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

          {report.questions.length > 0 && tabId !== undefined && (
            <AnswerCards tabId={tabId} questions={report.questions} posting={posting} />
          )}
        </>
      )}
    </div>
  );
}
