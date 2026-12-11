import { describe, expect, it, vi } from 'vitest';
import { runInTab, type DispatchDeps } from '../../../src/lib/autofill/dispatch';
import { LlmError } from '../../../src/lib/llm/client';
import type { FrameReport, MappingResult, PrepareResult, ScannedField } from '../../../src/lib/types';

function field(id: string, label = id): ScannedField {
  return { id, label, kind: 'text', options: [], required: false, maxLength: null, hasValue: false, section: '' };
}

function emptyReport(): FrameReport {
  return { filled: [], toCheck: [], questions: [] };
}

function prepared(pending: ScannedField[], report: Partial<FrameReport> = {}): PrepareResult {
  return { report: { ...emptyReport(), ...report }, pending };
}

function makeDeps(overrides: Partial<DispatchDeps> = {}): DispatchDeps {
  return {
    frames: async () => [
      { frameId: 0, url: 'https://example.com/apply' },
      { frameId: 7, url: 'https://forms.example.com/embed' },
    ],
    prepare: async (frameId) => (frameId === 0 ? prepared([field('af-1'), field('af-2:x')]) : prepared([field('af-1')])),
    apply: async (_frameId, results) => ({
      ...emptyReport(),
      filled: results.map((r) => ({ id: r.id, label: r.id, source: 'llm' as const })),
    }),
    inject: async () => undefined,
    map: async (fields) =>
      fields.map((f): MappingResult => ({ id: f.id, outcome: 'fill', value: { kind: 'text', text: 'v' }, path: 'firstName' })),
    ...overrides,
  };
}

describe('runInTab', () => {
  it('makes one model call across frames', async () => {
    const map = vi.fn(makeDeps().map);
    const apply = vi.fn(makeDeps().apply);
    const report = await runInTab(1, null, makeDeps({ map, apply }));

    expect(map).toHaveBeenCalledTimes(1);
    expect(map.mock.calls[0]?.[0].map((f) => f.id)).toEqual(['0:af-1', '0:af-2:x', '7:af-1']);
    expect(apply).toHaveBeenCalledTimes(2);
    expect(apply.mock.calls[0]?.[0]).toBe(0);
    expect(apply.mock.calls[0]?.[1].map((r) => r.id)).toEqual(['af-1', 'af-2:x']);
    expect(apply.mock.calls[1]?.[0]).toBe(7);
    expect(apply.mock.calls[1]?.[1].map((r) => r.id)).toEqual(['af-1']);
    expect(report.filled.map((f) => [f.frameId, f.id])).toEqual([
      [0, 'af-1'],
      [0, 'af-2:x'],
      [7, 'af-1'],
    ]);
    expect(report.errors).toEqual([]);
  });

  it('makes no model call when nothing is pending', async () => {
    const map = vi.fn(makeDeps().map);
    const apply = vi.fn(makeDeps().apply);
    const prepare = async () => prepared([], { filled: [{ id: 'af-1', label: 'Email', source: 'rule' }] });
    const report = await runInTab(1, null, makeDeps({ map, apply, prepare }));

    expect(map).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
    expect(report.filled).toHaveLength(2);
    expect(report.filled[0]).toMatchObject({ frameId: 0, id: 'af-1' });
  });

  it('keeps frame-level check entries from prepare', async () => {
    const prepare = async (frameId: number) =>
      prepared([], { toCheck: frameId === 7 ? [{ id: '', label: 'Captcha', reason: 'Solve this one yourself' }] : [] });
    const report = await runInTab(1, null, makeDeps({ prepare }));
    expect(report.toCheck).toEqual([{ frameId: 7, id: '', label: 'Captcha', reason: 'Solve this one yourself' }]);
  });

  it('marks pending fields when the model fails', async () => {
    const apply = vi.fn(makeDeps().apply);
    const map = vi.fn(async (): Promise<MappingResult[]> => {
      throw new LlmError('Could not reach http://localhost:11434', { hint: 'Set OLLAMA_ORIGINS' });
    });
    const report = await runInTab(1, null, makeDeps({ map, apply }));

    expect(apply.mock.calls[0]?.[1]).toEqual([
      { id: 'af-1', outcome: 'check', reason: 'Model not available' },
      { id: 'af-2:x', outcome: 'check', reason: 'Model not available' },
    ]);
    expect(apply.mock.calls[1]?.[1]).toEqual([{ id: 'af-1', outcome: 'check', reason: 'Model not available' }]);
    expect(report.errors).toEqual([{ message: 'Could not reach http://localhost:11434', hint: 'Set OLLAMA_ORIGINS' }]);
  });

  it('reports a plain message when the model fails with a non-LlmError', async () => {
    const map = async (): Promise<MappingResult[]> => {
      throw new Error('boom');
    };
    const report = await runInTab(1, null, makeDeps({ map }));
    expect(report.errors).toEqual([{ message: "Couldn't reach the model" }]);
  });

  it('retries an unreachable frame after injecting, then lists it', async () => {
    const inject = vi.fn(async () => undefined);
    const prepare = vi.fn(async (frameId: number): Promise<PrepareResult | null> => {
      if (frameId === 7) throw new Error('no receiver');
      return prepared([]);
    });
    const report = await runInTab(1, null, makeDeps({ inject, prepare }));

    expect(inject).toHaveBeenCalledTimes(1);
    expect(inject).toHaveBeenCalledWith(7);
    expect(prepare.mock.calls.filter(([id]) => id === 7)).toHaveLength(2);
    expect(report.toCheck).toEqual([
      {
        frameId: 7,
        id: '',
        label: 'Embedded frame on forms.example.com',
        reason: 'Applykit could not reach this part of the page',
      },
    ]);
  });

  it('lists a frame as unreachable when inject itself fails', async () => {
    const inject = async () => {
      throw new Error('no content script');
    };
    const prepare = async (frameId: number): Promise<PrepareResult | null> => {
      if (frameId === 7) throw new Error('no receiver');
      return prepared([]);
    };
    const report = await runInTab(1, null, makeDeps({ inject, prepare }));
    expect(report.toCheck.map((c) => c.frameId)).toEqual([7]);
  });

  it('recovers when the retry succeeds', async () => {
    let calls = 0;
    const prepare = async (): Promise<PrepareResult | null> => {
      calls += 1;
      if (calls === 1) throw new Error('no receiver');
      return prepared([]);
    };
    const report = await runInTab(1, null, makeDeps({ prepare, frames: async () => [{ frameId: 0, url: 'https://a.test/' }] }));
    expect(report.toCheck).toEqual([]);
  });

  it('ignores skipped frames and non-http frames that throw', async () => {
    const inject = vi.fn(async () => undefined);
    const prepare = async (frameId: number): Promise<PrepareResult | null> => {
      if (frameId === 0) return null;
      throw new Error('no receiver');
    };
    const frames = async () => [
      { frameId: 0, url: 'https://example.com/' },
      { frameId: 3, url: 'about:blank' },
    ];
    const report = await runInTab(1, null, makeDeps({ inject, prepare, frames }));
    expect(inject).not.toHaveBeenCalled();
    expect(report).toMatchObject({ filled: [], toCheck: [], questions: [], errors: [] });
  });

  it('lists a frame when applying its results fails', async () => {
    const apply = async (frameId: number): Promise<FrameReport> => {
      if (frameId === 7) throw new Error('frame gone');
      return emptyReport();
    };
    const report = await runInTab(1, null, makeDeps({ apply }));
    expect(report.toCheck).toEqual([
      { frameId: 7, id: '', label: 'Fields in this frame', reason: 'Applykit could not fill the rest of this part of the page' },
    ]);
  });

  it('logs the cause when prepare and map fail', async () => {
    const log = vi.fn();
    const prepareError = new Error('no receiver');
    const mapError = new Error('boom');
    const prepare = async (frameId: number): Promise<PrepareResult | null> => {
      if (frameId === 7) throw prepareError;
      return prepared([field('af-1')]);
    };
    const map = async (): Promise<MappingResult[]> => {
      throw mapError;
    };
    await runInTab(1, null, makeDeps({ log, prepare, map }));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('prepare failed'), prepareError);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('model call failed'), mapError);
  });

  it('ignores and logs a result id without a frame prefix', async () => {
    const log = vi.fn();
    const apply = vi.fn(makeDeps().apply);
    const map = async (): Promise<MappingResult[]> => [
      { id: 'af-1', outcome: 'check', reason: 'x' },
      { id: '0:af-1', outcome: 'check', reason: 'y' },
    ];
    const frames = async () => [{ frameId: 0, url: 'https://a.test/' }];
    const prepare = async () => prepared([field('af-1')]);
    await runInTab(1, null, makeDeps({ log, apply, map, frames, prepare }));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('af-1'), null);
    expect(apply.mock.calls[0]?.[1]).toEqual([{ id: 'af-1', outcome: 'check', reason: 'y' }]);
  });

  it('deduplicates errors', async () => {
    const map = async (): Promise<MappingResult[]> => {
      throw new LlmError('Bad key', { status: 401 });
    };
    const apply = async (): Promise<FrameReport> => emptyReport();
    const report = await runInTab(1, null, makeDeps({ map, apply }));
    expect(report.errors).toEqual([{ message: 'Bad key' }]);
  });
});
