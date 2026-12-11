import { useEffect, useRef, useState } from 'react';
import { send } from '@/lib/messaging';
import { matchScore } from '@/lib/match/score';
import { ensureResumeText } from '@/lib/resume/text';
import type { Keyword, Keywords, MatchScore, Posting, Resume } from '@/lib/types';

const DISCLAIMER = 'Measures keyword coverage only, not a real ATS pass rate.';

type Asked = { state: 'waiting' } | { state: 'done'; keywords: Keywords } | { state: 'failed'; message: string; hint: string | undefined };

// A resume's score, or null when its text is empty or the posting has no keywords
interface Scored {
  empty: boolean;
  score: MatchScore | null;
}

interface Props {
  tabId: number;
  posting: Posting;
  auto: boolean;
  resumes: Resume[];
  selectedId: string;
  onBest: (resumeId: string) => void;
  onKeywords: (keywords: Keywords | null) => void;
  onScores: (scores: Record<string, MatchScore | null>) => void;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// The best-scoring resume with a PDF; the default wins a tie, then the list order
function bestResume(resumes: Resume[], scored: Record<string, Scored>): string | null {
  const ordered = [...resumes].sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  let best: { id: string; score: number } | null = null;
  for (const resume of ordered) {
    const score = scored[resume.id]?.score?.score;
    if (resume.pdfName === null || score === undefined) continue;
    if (best === null || score > best.score) best = { id: resume.id, score };
  }
  return best?.id ?? null;
}

function TermList({ label, terms, mustHave }: { label: string; terms: string[]; mustHave: Set<string> }) {
  const marked = terms.filter((term) => mustHave.has(term));
  return (
    <p className="meta">
      {`${label}: ${terms.length === 0 ? 'none' : terms.join(', ')}`}
      {marked.length > 0 && <small>{`must-have: ${marked.join(', ')}`}</small>}
    </p>
  );
}

export function MatchSection({ tabId, posting, auto, resumes, selectedId, onBest, onKeywords, onScores }: Props) {
  const [armedFor, setArmedFor] = useState('');
  const [asked, setAsked] = useState<Asked | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [scored, setScored] = useState<Record<string, Scored>>({});
  const callbacks = useRef({ onBest, onKeywords, onScores });
  callbacks.current = { onBest, onKeywords, onScores };
  const bestFor = useRef<number | null>(null);

  const postingKey = `${posting.url}\n${posting.text}`;
  const asking = auto || armedFor === postingKey;
  const keywords = asked?.state === 'done' ? asked.keywords : null;

  useEffect(() => {
    if (!asking) {
      setAsked(null);
      callbacks.current.onKeywords(null);
      return;
    }
    let alive = true;
    setAsked({ state: 'waiting' });
    callbacks.current.onKeywords(null);
    send('match:keywords', { tabId })
      .then((reply) => {
        if (!alive) return;
        if (reply.ok) {
          setAsked({ state: 'done', keywords: reply.keywords });
          callbacks.current.onKeywords(reply.keywords);
        } else {
          setAsked({ state: 'failed', message: reply.message, hint: reply.hint });
        }
      })
      .catch((error: unknown) => {
        if (alive) setAsked({ state: 'failed', message: messageOf(error), hint: undefined });
      });
    return () => {
      alive = false;
    };
  }, [asking, tabId, posting.at, attempt]);

  useEffect(() => {
    if (!keywords) {
      setScored({});
      callbacks.current.onScores({});
      return;
    }
    let alive = true;
    void Promise.all(
      resumes.map(async (resume): Promise<[string, Scored]> => {
        const text = await ensureResumeText(resume).catch(() => '');
        return [resume.id, { empty: text === '', score: matchScore(keywords, text) }];
      }),
    ).then((entries) => {
      if (!alive) return;
      const next = Object.fromEntries(entries);
      setScored(next);
      callbacks.current.onScores(Object.fromEntries(entries.map(([id, entry]) => [id, entry.score])));
      const best = bestResume(resumes, next);
      if (best !== null && bestFor.current !== posting.at) {
        bestFor.current = posting.at;
        callbacks.current.onBest(best);
      }
    });
    return () => {
      alive = false;
    };
  }, [keywords, resumes, posting.at]);

  const selected = scored[selectedId]?.score ?? null;
  const mustHave = new Set(keywords?.high.map((keyword: Keyword) => keyword.term));

  return (
    <section className="section">
      {!asking && (
        <div className="row">
          <button type="button" className="btn" onClick={() => setArmedFor(postingKey)}>
            Score this page
          </button>
        </div>
      )}
      {asked?.state === 'waiting' && <p className="meta">Reading the posting's keywords...</p>}
      {asked?.state === 'failed' && (
        <>
          <p className="status bad">
            {asked.message}
            {asked.hint && <small>{asked.hint}</small>}
          </p>
          <div className="row">
            <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
          </div>
        </>
      )}
      {keywords && (
        <>
          <ul className="list">
            {resumes.map((resume) => {
              const entry = scored[resume.id];
              return (
                <li key={resume.id}>
                  <div>
                    {entry?.empty
                      ? `${resume.name} No text to score`
                      : entry?.score
                        ? `${resume.name} ${entry.score.score}% ${entry.score.tier}`
                        : resume.name}
                  </div>
                </li>
              );
            })}
          </ul>
          {selected && (
            <>
              <TermList label="Matching" terms={selected.matched} mustHave={mustHave} />
              <TermList label="Missing" terms={selected.missing} mustHave={mustHave} />
            </>
          )}
        </>
      )}
      <p className="meta">{DISCLAIMER}</p>
    </section>
  );
}
