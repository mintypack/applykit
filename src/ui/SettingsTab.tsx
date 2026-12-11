import { useEffect, useState } from 'react';
import { send } from '@/lib/messaging';
import { MemorySection } from './MemorySection';
import { getSettings, saveSettings } from '@/lib/storage/settings';
import type { Effort, Settings, TaskGroup, TestResult } from '@/lib/types';

const EFFORTS: Effort[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

const EFFORT_ROWS: { group: TaskGroup; label: string }[] = [
  { group: 'autofill', label: 'Autofill and keywords' },
  { group: 'answers', label: 'Answers' },
  { group: 'tailoring', label: 'Tailoring and cover letters' },
];

const INSTRUCTION_ROWS: { key: keyof Settings['instructions']; label: string }[] = [
  { key: 'answers', label: 'Answer instructions' },
  { key: 'coverLetters', label: 'Cover letter instructions' },
  { key: 'tailoring', label: 'Tailoring instructions' },
];

export function SettingsTab() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);

  useEffect(() => {
    void getSettings().then(setSettings);
  }, []);

  if (!settings) return null;

  const save = () => void saveSettings(settings);

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      await saveSettings(settings);
      setResult(await send('llm:test', {}));
    } catch (error) {
      setResult({ ok: false, message: error instanceof Error ? error.message : String(error) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="stack">
      <section className="section">
        <h2>Endpoint</h2>
        <label className="field">
          <span>Base URL</span>
          <input
            value={settings.baseUrl}
            onChange={(e) => setSettings({ ...settings, baseUrl: e.target.value })}
            onBlur={save}
          />
        </label>
        <div className="field">
          <label htmlFor="api-key">API key</label>
          <input
            id="api-key"
            type="password"
            autoComplete="off"
            value={settings.apiKey}
            onChange={(e) => setSettings({ ...settings, apiKey: e.target.value })}
            onBlur={save}
          />
          <small>Stored on this computer in plain text.</small>
        </div>
        <label className="field">
          <span>Model</span>
          <input
            value={settings.model}
            onChange={(e) => setSettings({ ...settings, model: e.target.value })}
            onBlur={save}
          />
        </label>
        <div className="row">
          <button type="button" className="btn" disabled={testing} onClick={() => void test()}>
            {testing ? 'Testing...' : 'Test connection'}
          </button>
          {result && (
            <p className={result.ok ? 'status ok' : 'status bad'} role="status">
              {result.ok ? `Connected to ${result.model}` : result.message}
              {!result.ok && result.hint && <small>{result.hint}</small>}
            </p>
          )}
        </div>
      </section>

      <section className="section">
        <h2>Reasoning effort</h2>
        {EFFORT_ROWS.map(({ group, label }) => (
          <label className="field" key={group}>
            <span>{label}</span>
            <select
              value={settings.effort[group] ?? ''}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  effort: { ...settings.effort, [group]: e.target.value === '' ? null : (e.target.value as Effort) },
                })
              }
              onBlur={save}
            >
              <option value="">Default</option>
              {EFFORTS.map((effort) => (
                <option key={effort} value={effort}>
                  {effort}
                </option>
              ))}
            </select>
          </label>
        ))}
      </section>

      <section className="section">
        <h2>Instructions</h2>
        {INSTRUCTION_ROWS.map(({ key, label }) => (
          <label className="field" key={key}>
            <span>{label}</span>
            <textarea
              rows={3}
              value={settings.instructions[key]}
              onChange={(e) =>
                setSettings({ ...settings, instructions: { ...settings.instructions, [key]: e.target.value } })
              }
              onBlur={save}
            />
          </label>
        ))}
      </section>

      <MemorySection />
    </div>
  );
}
