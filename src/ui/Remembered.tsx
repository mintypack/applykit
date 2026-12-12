import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { send } from '@/lib/messaging';
import { getRemembered, REMEMBERED_KEY } from '@/lib/storage/memory';
import type { RememberedEntry } from '@/lib/types';
import { messageOf } from '@/lib/errors';

// What Applykit saved on its own, each with Undo and Dismiss; entries stay until the owner acts
export function Remembered() {
  const [entries, setEntries] = useState<RememberedEntry[]>([]);
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => setEntries(await getRemembered()), []);

  useEffect(() => {
    void refresh();
    const onChanged = (changes: Record<string, unknown>, area: string) => {
      if (area === 'session' && REMEMBERED_KEY in changes) void refresh();
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => browser.storage.onChanged.removeListener(onChanged);
  }, [refresh]);

  const act = async (type: 'memory:undo' | 'memory:dismiss', undoId: string) => {
    try {
      await send(type, { undoId });
      setMessage('');
    } catch (error) {
      setMessage(messageOf(error));
    }
    await refresh();
  };

  if (entries.length === 0 && message === '') return null;

  return (
    <section className="section">
      <h2>Remembered</h2>
      <ul className="list">
        {entries.map((entry) => (
          <li key={entry.undoId}>
            <div>{entry.text}</div>
            <div className="row">
              <button type="button" className="btn" onClick={() => void act('memory:undo', entry.undoId)}>
                Undo
              </button>
              <button type="button" className="btn quiet" onClick={() => void act('memory:dismiss', entry.undoId)}>
                Dismiss
              </button>
            </div>
          </li>
        ))}
      </ul>
      {message && (
        <p className="status bad" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
