import { useCallback, useEffect, useState } from 'react';
import { send } from '@/lib/messaging';
import { deleteAnswer, deleteNote, getMemory, MAX_NOTE_LENGTH, updateNote, upsertAnswer } from '@/lib/storage/memory';
import type { Memory, SavedAnswer } from '@/lib/types';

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
  }, [refresh]);

  const add = async () => {
    const reply = await send('memory:addNote', { text: newNote.trim(), source: 'manual' });
    if (reply.ok) {
      setNewNote('');
      setMessage('');
    } else {
      setMessage(reply.message);
    }
    await refresh();
  };

  const saveEdit = async (save: (text: string) => Promise<void>) => {
    if (!editing) return;
    try {
      await save(editing.text.trim());
      setEditing(null);
      setMessage('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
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

  const answerEditor = (answer: SavedAnswer) =>
    editor(() => void saveEdit((text) => upsertAnswer({ question: answer.question, section: answer.section, key: answer.key, answer: text }).then(() => undefined)), 4);

  return (
    <section className="section">
      <h2>Memory</h2>
      <h3>Notes</h3>
      {memory.notes.length === 0 && <p className="meta">No notes yet.</p>}
      {memory.notes.map((note) => (
        <div className="card" key={note.id}>
          {editing?.id === note.id ? (
            editor(() => void saveEdit((text) => updateNote(note.id, text)), 2)
          ) : (
            <>
              <div>{note.text}</div>
              <div className="meta">{note.source}</div>
              <div className="row">
                <button type="button" className="btn" onClick={() => setEditing({ id: note.id, text: note.text })}>
                  Edit
                </button>
                <button type="button" className="btn quiet" onClick={() => void deleteNote(note.id).then(refresh)}>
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
            answerEditor(answer)
          ) : (
            <>
              <div>{answer.answer}</div>
              <div className="row">
                <button type="button" className="btn" onClick={() => setEditing({ id: answer.id, text: answer.answer })}>
                  Edit
                </button>
                <button type="button" className="btn quiet" onClick={() => void deleteAnswer(answer.id).then(refresh)}>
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
