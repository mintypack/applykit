import { useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { FIELD_NOT_FOUND } from '@/lib/autofill/notFound';
import { send } from '@/lib/messaging';
import type { DraftReply, ErrorLine, Framed, Posting, QuestionItem } from '@/lib/types';

const SHORTER_NOTE = 'Make it shorter, about half as long';
const NO_POSTING = 'No posting captured, so drafts use only your profile and master.';
const RERUN_AUTOFILL = 'Autofill this page again, then insert.';

// What a card keeps between visits: the owner's text, the model's last draft, and its unchecked numbers
interface StoredDraft {
  text: string;
  draft: string;
  unverified: string[];
}
type StoredDrafts = Record<string, StoredDraft>;

function draftsKey(tabId: number): string {
  return `drafts:${tabId}`;
}

function entryKey(item: Framed<QuestionItem>): string {
  return `${item.frameId}:${item.id}`;
}

// Stable element id, so other parts of the panel can find a card
export function cardId(frameId: number, id: string): string {
  return `answer-${frameId}-${id}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface CardProps {
  tabId: number;
  item: Framed<QuestionItem>;
  stored: StoredDraft | undefined;
  onChange: (next: StoredDraft) => void;
}

function Card({ tabId, item, stored, onChange }: CardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorLine | null>(null);
  const [inserted, setInserted] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const noteId = `${cardId(item.frameId, item.id)}-note`;
  const textId = `${cardId(item.frameId, item.id)}-text`;

  const make = async (withNote: string | null) => {
    setBusy(true);
    setError(null);
    setInserted(false);
    try {
      const reply: DraftReply = await send('draft:make', { tabId, question: item.label, maxLength: item.maxLength, note: withNote });
      if (reply.ok) onChange({ text: reply.text, draft: reply.text, unverified: reply.unverified });
      else setError({ message: reply.message, hint: reply.hint });
    } catch (failure) {
      setError({ message: messageOf(failure) });
    } finally {
      setBusy(false);
    }
  };

  const insert = async () => {
    if (!stored) return;
    setBusy(true);
    setError(null);
    setInserted(false);
    try {
      const reply = await send('draft:insert', {
        tabId,
        frameId: item.frameId,
        id: item.id,
        question: item.label,
        text: stored.text,
        draft: stored.draft,
      });
      if (reply.ok) setInserted(true);
      else setError({ message: reply.message === FIELD_NOT_FOUND ? RERUN_AUTOFILL : reply.message });
    } catch (failure) {
      setError({ message: messageOf(failure) });
    } finally {
      setBusy(false);
    }
  };

  const length = stored?.text.length ?? 0;
  const over = item.maxLength !== null && length > item.maxLength;

  return (
    <div className="answer-card" id={cardId(item.frameId, item.id)}>
      <div>
        {item.label}
        {item.maxLength !== null && <small>{`Limit ${item.maxLength} characters`}</small>}
      </div>
      {!stored && (
        <div className="row">
          <button type="button" className="btn" disabled={busy} onClick={() => void make(null)}>
            Draft
          </button>
        </div>
      )}
      {stored && (
        <>
          <textarea
            id={textId}
            aria-label={`Answer to ${item.label}`}
            rows={6}
            value={stored.text}
            onChange={(e) => {
              setInserted(false);
              onChange({ ...stored, text: e.target.value });
            }}
          />
          <span className={over ? 'count over' : 'count'}>{item.maxLength === null ? `${length}` : `${length} / ${item.maxLength}`}</span>
          {stored.unverified.length > 0 && (
            <p className="status check">{`Check: ${stored.unverified.join(', ')} are not in your profile or master.`}</p>
          )}
          <div className="row">
            <button type="button" className="btn primary" disabled={busy || over || stored.text.trim() === ''} onClick={() => void insert()}>
              Insert
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void make(note.trim() || null)}>
              Regenerate
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void make(SHORTER_NOTE)}>
              Shorter
            </button>
            <button type="button" className="btn quiet" onClick={() => setNoteOpen((open) => !open)}>
              Add a note
            </button>
          </div>
        </>
      )}
      {!stored && (
        <div className="row">
          <button type="button" className="btn quiet" onClick={() => setNoteOpen((open) => !open)}>
            Add a note
          </button>
        </div>
      )}
      {noteOpen && (
        <div className="field">
          <label htmlFor={noteId}>Note for this answer</label>
          <input id={noteId} type="text" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      )}
      {busy && <p className="meta">Working...</p>}
      {inserted && <p className="status ok">Inserted.</p>}
      {error && (
        <p className="status bad">
          {error.message}
          {error.hint && <small>{error.hint}</small>}
        </p>
      )}
    </div>
  );
}

interface AnswerCardsProps {
  tabId: number;
  questions: Framed<QuestionItem>[];
  posting: Posting | null;
}

export function AnswerCards({ tabId, questions, posting }: AnswerCardsProps) {
  const [drafts, setDrafts] = useState<StoredDrafts>({});
  const latest = useRef<StoredDrafts>({});
  const key = draftsKey(tabId);

  useEffect(() => {
    let alive = true;
    latest.current = {};
    setDrafts({});
    void browser.storage.session.get(key).then((stored) => {
      if (!alive) return;
      latest.current = (stored[key] as StoredDrafts | undefined) ?? {};
      setDrafts(latest.current);
    });
    // The background removes the drafts with the report, so a removal empties the cards
    const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      const change = changes[key];
      if (area !== 'session' || !change || (change.newValue !== undefined && change.newValue !== null)) return;
      latest.current = {};
      setDrafts({});
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(onChanged);
    };
  }, [key]);

  const update = (entry: string, next: StoredDraft) => {
    latest.current = { ...latest.current, [entry]: next };
    setDrafts(latest.current);
    void browser.storage.session.set({ [key]: latest.current });
  };

  return (
    <section className="section">
      <h2>Questions</h2>
      {posting === null && <p className="meta">{NO_POSTING}</p>}
      {questions.map((item) => (
        <Card key={entryKey(item)} tabId={tabId} item={item} stored={drafts[entryKey(item)]} onChange={(next) => update(entryKey(item), next)} />
      ))}
    </section>
  );
}
