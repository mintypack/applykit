import { useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { FIELD_NOT_FOUND } from '@/lib/autofill/notFound';
import { send } from '@/lib/messaging';
import { draftRequestKey, type DraftRequest } from '@/lib/draftRequest';
import type { DraftReply, ErrorLine, Framed, Posting, QuestionItem } from '@/lib/types';

const SHORTER_NOTE = 'Make it shorter, about half as long';
const NO_POSTING = 'No posting captured, so drafts use only your profile and master.';
const RERUN_AUTOFILL = 'Autofill this page again, then insert.';

// What a card keeps between visits: the question it answers, the owner's text, the model's last draft, and its unchecked numbers
interface StoredDraft {
  question: string;
  text: string;
  draft: string;
  unverified: string[];
}
type StoredDrafts = Record<string, StoredDraft>;

function draftsKey(tabId: number): string {
  return `drafts:${tabId}`;
}

function entryKey(item: { frameId: number; id: string }): string {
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
  // Set while a Draft button on the page asks for this card
  requested: boolean;
  onRequestHandled: () => void;
  onChange: (next: StoredDraft) => void;
}

function Card({ tabId, item, stored, requested, onRequestHandled, onChange }: CardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorLine | null>(null);
  const [inserted, setInserted] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const noteId = `${cardId(item.frameId, item.id)}-note`;
  const textId = `${cardId(item.frameId, item.id)}-text`;
  const cardRef = useRef<HTMLDivElement>(null);
  const handlingRequest = useRef(false);

  const typedNote = noteOpen ? note.trim() || null : null;

  const make = async (withNote: string | null) => {
    setBusy(true);
    setError(null);
    setInserted(false);
    try {
      const reply: DraftReply = await send('draft:make', { tabId, question: item.label, maxLength: item.maxLength, note: withNote });
      if (reply.ok) {
        onChange({ question: item.label, text: reply.text, draft: reply.text, unverified: reply.unverified });
        setNote('');
        setNoteOpen(false);
      } else setError({ message: reply.message, hint: reply.hint });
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

  // A request from the page shows the card and drafts it, unless it already has a draft or one is on the way
  useEffect(() => {
    // The ref keeps a StrictMode second run of this effect from drafting twice
    if (!requested) {
      handlingRequest.current = false;
      return;
    }
    if (handlingRequest.current) return;
    handlingRequest.current = true;
    onRequestHandled();
    cardRef.current?.scrollIntoView({ block: 'center' });
    if (!stored && !busy) void make(typedNote);
  }, [requested]);

  const length = stored?.text.length ?? 0;
  const over = item.maxLength !== null && length > item.maxLength;

  return (
    <div className="answer-card" id={cardId(item.frameId, item.id)} ref={cardRef}>
      <div>
        {item.label}
        {item.maxLength !== null && <small>{`Limit ${item.maxLength} characters`}</small>}
      </div>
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
        </>
      )}
      <div className="row">
        {stored ? (
          <>
            <button type="button" className="btn primary" disabled={busy || over || stored.text.trim() === ''} onClick={() => void insert()}>
              Insert
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void make(typedNote)}>
              Regenerate
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void make(SHORTER_NOTE)}>
              Shorter
            </button>
          </>
        ) : (
          <button type="button" className="btn" disabled={busy} onClick={() => void make(typedNote)}>
            Draft
          </button>
        )}
        <button type="button" className="btn quiet" onClick={() => setNoteOpen((open) => !open)}>
          Add a note
        </button>
      </div>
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

// Stored writes run one after another so two quick writes never lose one another's entry
let writeQueue: Promise<unknown> = Promise.resolve();

function storeDraft(key: string, entry: string, next: StoredDraft): void {
  const write = async () => {
    const stored = ((await browser.storage.session.get(key))[key] as StoredDrafts | undefined) ?? {};
    await browser.storage.session.set({ [key]: { ...stored, [entry]: next } });
  };
  writeQueue = writeQueue.then(write, write);
}

export function AnswerCards({ tabId, questions, posting }: AnswerCardsProps) {
  const [drafts, setDrafts] = useState<StoredDrafts>({});
  // The card a request from the page points at, until that card takes it
  const [request, setRequest] = useState<string | null>(null);
  const currentKey = useRef('');
  const questionsRef = useRef(questions);
  const key = draftsKey(tabId);
  currentKey.current = key;
  questionsRef.current = questions;

  useEffect(() => {
    let alive = true;
    let loaded = false;
    let early: DraftRequest | undefined;
    const requestKey = draftRequestKey(tabId);
    setDrafts({});
    setRequest(null);
    // Clears a request from the page and points it at its card, if the panel shows one
    const take = (value: DraftRequest | undefined) => {
      if (!value) return;
      browser.storage.session.remove(requestKey).catch((error: unknown) => console.error('Applykit: could not clear the draft request', error));
      const entry = entryKey(value);
      if (!questionsRef.current.some((item) => entryKey(item) === entry)) return;
      setRequest(entry);
    };
    void browser.storage.session.get([key, requestKey]).then((stored) => {
      if (!alive) return;
      const loadedDrafts = (stored[key] as StoredDrafts | undefined) ?? {};
      setDrafts((current) => ({ ...loadedDrafts, ...current }));
      loaded = true;
      take(early ?? (stored[requestKey] as DraftRequest | undefined));
    });
    // The background removes the drafts with the report, so a removal empties the cards
    const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area !== 'session') return;
      const requested = changes[requestKey]?.newValue as DraftRequest | undefined;
      // A request waits for the stored drafts, so a card that has one is not drafted again
      if (requested && !loaded) early = requested;
      else if (requested) take(requested);
      const change = changes[key];
      if (!change || (change.newValue !== undefined && change.newValue !== null)) return;
      setDrafts({});
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(onChanged);
    };
  }, [key, tabId]);

  // A change is stored under the tab that asked for it; the cards show it only while that tab is still shown
  const update = (requestKey: string, entry: string, next: StoredDraft) => {
    storeDraft(requestKey, entry, next);
    if (currentKey.current === requestKey) setDrafts((current) => ({ ...current, [entry]: next }));
  };

  return (
    <section className="section">
      <h2>Questions</h2>
      {posting === null && <p className="meta">{NO_POSTING}</p>}
      {questions.map((item) => {
        const stored = drafts[entryKey(item)];
        return (
          <Card
            key={`${tabId}:${entryKey(item)}`}
            tabId={tabId}
            item={item}
            stored={stored?.question === item.label ? stored : undefined}
            requested={request === entryKey(item)}
            onRequestHandled={() => setRequest(null)}
            onChange={(next) => update(key, entryKey(item), next)}
          />
        );
      })}
    </section>
  );
}
