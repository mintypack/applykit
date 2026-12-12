import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { send } from '@/lib/messaging';
import { getMemory, MAX_NOTE_LENGTH } from '@/lib/storage/memory';
import type { Memory, MemoryReply, Msg } from '@/lib/types';
import { messageOf } from '@/lib/errors';

interface Editing {
  id: string;
  text: string;
}

export function MemorySection() {
  const [memory, setMemory] = useState<Memory>({ notes: [], answers: [] });
  const [newNote, setNewNote] = useState('');
  const [message, setMessage] = useState('');
  const [editing, setEditing] = useState<Editing | null>(null);

  const refresh = useCallback(async () => setMemory(await getMemory()), []);

  useEffect(() => {
    void refresh();
    const onChanged = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && 'memory' in changes) void refresh();
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => browser.storage.onChanged.removeListener(onChanged);
  }, [refresh]);

  // Sends one write to the background and shows its message or the send error; true when it worked
  const write = async (request: Msg): Promise<boolean> => {
    try {
      const { type, ...payload } = request;
      const reply = (await send(type, payload as never)) as MemoryReply;
      setMessage(reply.ok ? '' : reply.message);
      return reply.ok;
    } catch (error) {
      setMessage(messageOf(error));
      return false;
    }
  };

  const add = async () => {
    if (await write({ type: 'memory:addNote', text: newNote.trim(), source: 'manual' })) setNewNote('');
    await refresh();
  };

  const remove = async (request: Msg) => {
    await write(request);
    await refresh();
  };

  const saveEdit = async (request: Msg) => {
    if (await write(request)) setEditing(null);
    await refresh();
  };

  const editor = (onSave: () => void, rows: number) => (
    <>
      <textarea
        rows={rows}
        aria-label="Edit text"
        value={editing?.text ?? ''}
        onChange={(e) => editing && setEditing({ ...editing, text: e.target.value })}
      />
      <div className="row">
        <button type="button" className="btn" disabled={(editing?.text.trim() ?? '') === ''} onClick={onSave}>
          Save
        </button>
        <button type="button" className="btn quiet" onClick={() => setEditing(null)}>
          Cancel
        </button>
      </div>
    </>
  );

  return (
    <section className="section">
      <h2>Memory</h2>
      <h3>Notes</h3>
      {memory.notes.length === 0 && <p className="meta">No notes yet.</p>}
      {memory.notes.map((note) => (
        <div className="card" key={note.id}>
          {editing?.id === note.id ? (
            editor(() => void saveEdit({ type: 'memory:updateNote', id: note.id, text: editing.text.trim() }), 2)
          ) : (
            <>
              <div>{note.text}</div>
              <div className="meta">{note.source}</div>
              <div className="row">
                <button type="button" className="btn" onClick={() => setEditing({ id: note.id, text: note.text })}>
                  Edit
                </button>
                <button type="button" className="btn quiet" onClick={() => void remove({ type: 'memory:deleteNote', id: note.id })}>
                  Delete
                </button>
              </div>
            </>
          )}
        </div>
      ))}
      <label className="field">
        <span>New note</span>
        <textarea rows={2} maxLength={MAX_NOTE_LENGTH} value={newNote} onChange={(e) => setNewNote(e.target.value)} />
      </label>
      {message && (
        <p className="status bad" role="status">
          {message}
        </p>
      )}
      <div className="row">
        <button type="button" className="btn" disabled={newNote.trim() === ''} onClick={() => void add()}>
          Add note
        </button>
      </div>

      <h3>Saved answers</h3>
      {memory.answers.length === 0 && <p className="meta">No saved answers yet.</p>}
      {memory.answers.map((answer) => (
        <div className="card" key={answer.id}>
          <div className="card-title">
            {answer.question}
            {answer.section && <span className="meta"> ({answer.section})</span>}
          </div>
          {editing?.id === answer.id ? (
            editor(() => void saveEdit({ type: 'memory:saveAnswer', id: answer.id, answer: editing.text.trim() }), 4)
          ) : (
            <>
              <div>{answer.answer}</div>
              <div className="row">
                <button type="button" className="btn" onClick={() => setEditing({ id: answer.id, text: answer.answer })}>
                  Edit
                </button>
                <button type="button" className="btn quiet" onClick={() => void remove({ type: 'memory:deleteAnswer', id: answer.id })}>
                  Delete
                </button>
              </div>
            </>
          )}
        </div>
      ))}
    </section>
  );
}
