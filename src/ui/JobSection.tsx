import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { send } from '@/lib/messaging';
import { getAnswerLog } from '@/lib/storage/answerLog';
import { listApplications, onApplicationsChanged, saveApplication } from '@/lib/storage/applications';
import { answersForJob, findJob, jobKey, sourceOf, urlMatches } from '@/lib/tracker/identity';
import { formatShortDate, newApplication, setStatus } from '@/lib/tracker/status';
import type { Application, Keywords, MatchScore, Posting, Resume } from '@/lib/types';
import { messageOf } from '@/lib/errors';

interface Props {
  tabId: number;
  tabUrl: string;
  posting: Posting | null;
  keywords: Keywords | null;
  resume: Resume | null;
  score: MatchScore | null;
}

type Field = 'title' | 'company' | 'location';

const FIELDS: { field: Field; label: string }[] = [
  { field: 'title', label: 'Title' },
  { field: 'company', label: 'Company' },
  { field: 'location', label: 'Location' },
];

function sameKey(a: string, b: string): boolean {
  const key = jobKey(a);
  return key !== null && key === jobKey(b);
}

// Save posting keeps a posting url; the tab becomes the application url when it is another page of the job
function postingUrls(app: Application, tabUrl: string): Pick<Application, 'postingUrl' | 'applicationUrl'> {
  if (app.postingUrl === '') return { postingUrl: tabUrl, applicationUrl: app.applicationUrl };
  if (app.applicationUrl === '' && !sameKey(tabUrl, app.postingUrl)) return { postingUrl: app.postingUrl, applicationUrl: tabUrl };
  return { postingUrl: app.postingUrl, applicationUrl: app.applicationUrl };
}

// Save as applied makes the tab the application url and fills an empty posting url from a posting on another page
function appliedUrls(app: Application, tabUrl: string, posting: Posting | null): Pick<Application, 'postingUrl' | 'applicationUrl'> {
  if (app.postingUrl !== '') return { postingUrl: app.postingUrl, applicationUrl: tabUrl };
  const fromPosting = posting !== null && !sameKey(posting.url, tabUrl) ? posting.url : '';
  return { postingUrl: fromPosting, applicationUrl: tabUrl };
}

function storedPosting(posting: Posting | null): Application['posting'] {
  return posting ? { title: posting.title, text: posting.text } : null;
}

function similarLine(app: Application): string {
  const place = app.location === '' ? '' : `, ${app.location}`;
  return `${app.title} at ${app.company}${place}, ${app.status} ${formatShortDate(app.statusDate)}`;
}

async function sourceFor(tabId: number, tabUrl: string): Promise<string> {
  const key = `source:${tabId}`;
  const stored = (await browser.storage.session.get(key))[key] as string | undefined;
  return stored ?? sourceOf(tabUrl);
}

export function JobSection({ tabId, tabUrl, posting, keywords, resume, score }: Props) {
  const [apps, setApps] = useState<Application[] | null>(null);
  const [typed, setTyped] = useState<Partial<Record<Field, string>>>({});
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [applied, setApplied] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [loadProblem, setLoadProblem] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      void listApplications().then(
        (all) => {
          if (!alive) return;
          setApps(all);
          setLoadProblem(null);
        },
        (error: unknown) => {
          if (alive) setLoadProblem(`Couldn't load your jobs: ${messageOf(error)}`);
        },
      );
    load();
    const unsubscribe = onApplicationsChanged(load);
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  const known = apps ?? [];
  const urlMatch = known.find((app) => urlMatches(app, jobKey(tabUrl))) ?? null;
  const chosen = known.find((app) => app.id === chosenId) ?? null;
  const prefill = urlMatch ?? chosen;
  const value = (field: Field): string => typed[field] ?? (prefill?.[field] || keywords?.[field] || '');
  const title = value('title');
  const company = value('company');
  const location = value('location');

  const { match, similar } = findJob(known, { url: tabUrl, title, company });
  const target = match ?? chosen;
  const asking = target === null && !dismissed && similar.length > 0;
  const blocked = apps === null || saving || title.trim() === '' || company.trim() === '';

  const run = async (save: () => Promise<Application>) => {
    setSaving(true);
    setProblem(null);
    try {
      const saved = await save();
      setChosenId(saved.id);
    } catch (error) {
      setProblem(`Couldn't save this job: ${messageOf(error)}`);
    } finally {
      setSaving(false);
    }
  };

  const savePosting = () =>
    run(async () => {
      let current = posting;
      if (current === null) {
        current = await send('posting:capture', { tabId, force: true }).catch(() => null);
      }
      if (target === null) {
        const fresh = newApplication({
          title,
          company,
          location,
          status: 'Saved',
          posting: storedPosting(current),
          keywords,
          source: await sourceFor(tabId, tabUrl),
        });
        return saveApplication({ ...fresh, ...postingUrls(fresh, tabUrl) });
      }
      return saveApplication({
        ...target,
        title,
        company,
        location,
        posting: target.posting ?? storedPosting(current),
        keywords: target.keywords ?? keywords,
        ...postingUrls(target, tabUrl),
      });
    });

  const saveApplied = () =>
    run(async () => {
      const appliedResume = resume ? { resumeId: resume.id, name: resume.name, score: score?.score ?? null } : null;
      let updated: Application;
      if (target === null) {
        const fresh = newApplication({
          title,
          company,
          location,
          status: 'Applied',
          posting: storedPosting(posting),
          keywords,
          resume: appliedResume,
          source: await sourceFor(tabId, tabUrl),
        });
        updated = { ...fresh, ...appliedUrls(fresh, tabUrl, posting) };
      } else {
        const moved = target.status === 'Saved' ? setStatus(target, 'Applied') : target;
        updated = {
          ...moved,
          title,
          company,
          location,
          posting: moved.posting ?? storedPosting(posting),
          keywords: moved.keywords ?? keywords,
          resume: appliedResume ?? moved.resume,
          ...appliedUrls(moved, tabUrl, posting),
        };
      }
      const answers = answersForJob(await getAnswerLog(), updated);
      const saved = await saveApplication({ ...updated, answers: [...updated.answers, ...answers] });
      setApplied(true);
      return saved;
    });

  return (
    <section className="section">
      {target && <p className="meta">{`In tracker: ${target.status} since ${formatShortDate(target.statusDate)}`}</p>}
      {FIELDS.map(({ field, label }) => (
        <div key={field} className="field">
          <label htmlFor={`job-${field}`}>{label}</label>
          <input
            id={`job-${field}`}
            value={value(field)}
            onChange={(e) => setTyped((current) => ({ ...current, [field]: e.target.value }))}
          />
        </div>
      ))}
      {asking && (
        <>
          <p className="meta">Is this the same job?</p>
          <ul className="list">
            {similar.map((app) => (
              <li key={app.id}>
                <div>{similarLine(app)}</div>
                <button type="button" className="btn quiet" onClick={() => setChosenId(app.id)}>
                  Yes
                </button>
              </li>
            ))}
          </ul>
          <div className="row">
            <button type="button" className="btn quiet" onClick={() => setDismissed(true)}>
              No
            </button>
          </div>
        </>
      )}
      <div className="row">
        {(target === null || target.status === 'Saved') && (
          <button type="button" className="btn" disabled={blocked} onClick={() => void savePosting()}>
            Save posting
          </button>
        )}
        <button type="button" className="btn primary" disabled={blocked} onClick={() => void saveApplied()}>
          Save as applied
        </button>
      </div>
      {applied && <p className="status ok">Saved as applied</p>}
      {loadProblem && <p className="status bad">{loadProblem}</p>}
      {problem && <p className="status bad">{problem}</p>}
    </section>
  );
}
