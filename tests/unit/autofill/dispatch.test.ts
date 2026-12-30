import { describe, expect, it, vi } from 'vitest';
import { runInTab, type DispatchDeps } from '../../../src/lib/autofill/dispatch';
import { savedKey } from '../../../src/lib/autofill/savedAnswers';
import { LlmError } from '../../../src/lib/llm/client';
import type { FrameReport, MappingResult, PrepareResult, SavedAnswer, ScannedField } from '../../../src/lib/types';

const NO_RECEIVER = 'Could not establish connection. Receiving end does not exist.';

function field(id: string, label = id): ScannedField {
  return { id, label, kind: 'text', options: [], required: false, maxLength: null, hasValue: false, section: '', typeable: false };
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
    followUp: async () => prepared([]),
    apply: async (_frameId, results) => ({
      ...emptyReport(),
      filled: results.map((r) => ({ id: r.id, label: r.id, section: '', source: 'llm' as const })),
    }),
    inject: async () => undefined,
    savedAnswers: async () => [],
    map: async (fields) =>
      fields.map((f): MappingResult => ({ id: f.id, outcome: 'fill', value: { kind: 'text', text: 'v' }, path: 'firstName' })),
    ...overrides,
  };
}

describe('runInTab', () => {
  it('makes one model call across frames', async () => {
    const map = vi.fn(makeDeps().map);
    const apply = vi.fn(makeDeps().apply);
    const report = await runInTab(makeDeps({ map, apply }));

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
    const prepare = async () => prepared([], { filled: [{ id: 'af-1', label: 'Email', section: '', source: 'rule' }] });
    const report = await runInTab(makeDeps({ map, apply, prepare }));

    expect(map).not.toHaveBeenCalled();
    expect(apply.mock.calls).toEqual([
      [0, []],
      [7, []],
    ]);
    expect(report.filled).toHaveLength(2);
    expect(report.filled[0]).toMatchObject({ frameId: 0, id: 'af-1' });
  });

  it('keeps frame-level check entries from prepare', async () => {
    const prepare = async (frameId: number) =>
      prepared([], { toCheck: frameId === 7 ? [{ id: '', label: 'Captcha', section: '', reason: 'Solve this one yourself' }] : [] });
    const report = await runInTab(makeDeps({ prepare }));
    expect(report.toCheck).toEqual([{ frameId: 7, id: '', label: 'Captcha', section: '', reason: 'Solve this one yourself' }]);
  });

  it('marks pending fields when the model fails', async () => {
    const apply = vi.fn(makeDeps().apply);
    const map = vi.fn(async (): Promise<MappingResult[]> => {
      throw new LlmError('Could not reach http://localhost:11434', { hint: 'Set OLLAMA_ORIGINS' });
    });
    const report = await runInTab(makeDeps({ map, apply }));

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
    const report = await runInTab(makeDeps({ map }));
    expect(report.errors).toEqual([{ message: "Couldn't reach the model" }]);
  });

  it('apply reaches a frame with nothing pending', async () => {
    const apply = vi.fn(makeDeps().apply);
    const prepare = async (frameId: number) => (frameId === 0 ? prepared([field('af-1')]) : prepared([]));
    await runInTab(makeDeps({ apply, prepare }));
    expect(apply.mock.calls.map(([frameId, results]) => [frameId, results.length])).toEqual([
      [0, 1],
      [7, 0],
    ]);
  });

  it('does not apply to a frame it could not reach', async () => {
    const apply = vi.fn(makeDeps().apply);
    const inject = async () => {
      throw new Error('no content script');
    };
    const prepare = async (frameId: number): Promise<PrepareResult | null> => {
      if (frameId === 7) throw new Error(NO_RECEIVER);
      return prepared([]);
    };
    await runInTab(makeDeps({ apply, inject, prepare }));
    expect(apply.mock.calls.map(([frameId]) => frameId)).toEqual([0]);
  });

  it('re-injects only when the receiving end does not exist', async () => {
    const inject = vi.fn(async () => undefined);
    const prepare = vi.fn(async (frameId: number): Promise<PrepareResult | null> => {
      if (frameId === 7) throw new Error('Cannot read properties of null');
      return prepared([]);
    });
    const report = await runInTab(makeDeps({ inject, prepare }));

    expect(inject).not.toHaveBeenCalled();
    expect(prepare.mock.calls.filter(([id]) => id === 7)).toHaveLength(1);
    expect(report.toCheck).toEqual([
      {
        frameId: 7,
        id: '',
        label: 'Embedded frame on forms.example.com',
        section: '',
        reason: 'Applykit could not reach this part of the page',
      },
    ]);
  });

  it('reports a top frame on a non-web page as a page Applykit cannot run on', async () => {
    const inject = vi.fn(async () => undefined);
    const prepare = async (): Promise<PrepareResult | null> => {
      throw new Error(NO_RECEIVER);
    };
    const frames = async () => [{ frameId: 0, url: 'chrome://extensions/' }];
    const report = await runInTab(makeDeps({ inject, prepare, frames }));
    expect(inject).not.toHaveBeenCalled();
    expect(report.toCheck).toEqual([{ frameId: 0, id: '', label: 'This page', section: '', reason: "Applykit can't run on this page" }]);
  });

  it('reports a top frame that refuses injection as a page Applykit cannot run on', async () => {
    const inject = async () => {
      throw new Error('The extensions gallery cannot be scripted.');
    };
    const prepare = async (): Promise<PrepareResult | null> => {
      throw new Error(NO_RECEIVER);
    };
    const frames = async () => [{ frameId: 0, url: 'https://chromewebstore.google.com/' }];
    const report = await runInTab(makeDeps({ inject, prepare, frames }));
    expect(report.toCheck).toEqual([{ frameId: 0, id: '', label: 'This page', section: '', reason: "Applykit can't run on this page" }]);
  });

  it('retries an unreachable frame after injecting, then lists it', async () => {
    const inject = vi.fn(async () => undefined);
    const prepare = vi.fn(async (frameId: number): Promise<PrepareResult | null> => {
      if (frameId === 7) throw new Error(NO_RECEIVER);
      return prepared([]);
    });
    const report = await runInTab(makeDeps({ inject, prepare }));

    expect(inject).toHaveBeenCalledTimes(1);
    expect(inject).toHaveBeenCalledWith(7);
    expect(prepare.mock.calls.filter(([id]) => id === 7)).toHaveLength(2);
    expect(report.toCheck).toEqual([
      {
        frameId: 7,
        id: '',
        label: 'Embedded frame on forms.example.com',
        section: '',
        reason: 'Applykit could not reach this part of the page',
      },
    ]);
  });

  it('lists a frame as unreachable when inject itself fails', async () => {
    const inject = async () => {
      throw new Error('no content script');
    };
    const prepare = async (frameId: number): Promise<PrepareResult | null> => {
      if (frameId === 7) throw new Error(NO_RECEIVER);
      return prepared([]);
    };
    const report = await runInTab(makeDeps({ inject, prepare }));
    expect(report.toCheck.map((c) => c.frameId)).toEqual([7]);
  });

  it('recovers when the retry succeeds', async () => {
    let calls = 0;
    const prepare = async (): Promise<PrepareResult | null> => {
      calls += 1;
      if (calls === 1) throw new Error(NO_RECEIVER);
      return prepared([]);
    };
    const report = await runInTab(makeDeps({ prepare, frames: async () => [{ frameId: 0, url: 'https://a.test/' }] }));
    expect(report.toCheck).toEqual([]);
  });

  it('ignores skipped frames and non-http frames that throw', async () => {
    const inject = vi.fn(async () => undefined);
    const prepare = async (frameId: number): Promise<PrepareResult | null> => {
      if (frameId === 0) return null;
      throw new Error(NO_RECEIVER);
    };
    const frames = async () => [
      { frameId: 0, url: 'https://example.com/' },
      { frameId: 3, url: 'about:blank' },
    ];
    const report = await runInTab(makeDeps({ inject, prepare, frames }));
    expect(inject).not.toHaveBeenCalled();
    expect(report).toMatchObject({ filled: [], toCheck: [], questions: [], errors: [] });
  });

  it('lists a frame when applying its results fails', async () => {
    const apply = async (frameId: number): Promise<FrameReport> => {
      if (frameId === 7) throw new Error('frame gone');
      return emptyReport();
    };
    const report = await runInTab(makeDeps({ apply }));
    expect(report.toCheck).toEqual([
      { frameId: 7, id: '', label: 'Fields in this frame', section: '', reason: 'Applykit could not fill the rest of this part of the page' },
    ]);
  });

  it('logs the cause when prepare and map fail', async () => {
    const log = vi.fn();
    const prepareError = new Error(NO_RECEIVER);
    const mapError = new Error('boom');
    const prepare = async (frameId: number): Promise<PrepareResult | null> => {
      if (frameId === 7) throw prepareError;
      return prepared([field('af-1')]);
    };
    const map = async (): Promise<MappingResult[]> => {
      throw mapError;
    };
    await runInTab(makeDeps({ log, prepare, map }));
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
    await runInTab(makeDeps({ log, apply, map, frames, prepare }));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('af-1'), null);
    expect(apply.mock.calls[0]?.[1]).toEqual([{ id: 'af-1', outcome: 'check', reason: 'y' }]);
  });
});

describe('runInTab with saved answers', () => {
  const question = 'Are you open to relocation?';
  const saved: SavedAnswer = {
    id: 'a1',
    question,
    section: '',
    key: savedKey(question, ''),
    answer: 'Yes',
    at: 0,
  };

  it('saved answers fill matching pending fields and the model sees the rest', async () => {
    const prepare = vi.fn(async () => prepared([field('af-1', question), field('af-2', 'Favorite color')]));
    const apply = vi.fn(async (_frameId: number, results: MappingResult[]) => ({
      ...emptyReport(),
      filled: results.map((r) => ({ id: r.id, label: r.id, section: '', source: r.outcome === 'fill' && r.source === 'saved' ? ('saved' as const) : ('llm' as const) })),
    }));
    const map = vi.fn(async (fields: ScannedField[]) =>
      fields.map((f): MappingResult => ({ id: f.id, outcome: 'fill', value: { kind: 'text', text: 'blue' }, path: 'x' })),
    );
    const report = await runInTab(
      makeDeps({ frames: async () => [{ frameId: 0, url: 'https://a.test/' }], prepare, apply, map, savedAnswers: async () => [saved] }),
    );
    expect(map.mock.calls[0]?.[0].map((f) => f.id)).toEqual(['0:af-2']);
    expect(apply).toHaveBeenCalledWith(0, [
      { id: 'af-1', outcome: 'fill', value: { kind: 'text', text: 'Yes' }, path: 'saved', source: 'saved' },
      expect.objectContaining({ id: 'af-2' }),
    ]);
    expect(report.filled).toContainEqual({ id: 'af-1', label: 'af-1', section: '', source: 'saved', frameId: 0 });
  });

  it('the model is not called when saved answers cover every pending field', async () => {
    const map = vi.fn(makeDeps().map);
    await runInTab(
      makeDeps({
        frames: async () => [{ frameId: 0, url: 'https://a.test/' }],
        prepare: async () => prepared([field('af-1', question)]),
        map,
        savedAnswers: async () => [saved],
      }),
    );
    expect(map).not.toHaveBeenCalled();
  });

  it('a rule-filled how-did-you-hear field is not touched by a saved answer', async () => {
    const hear = 'How did you hear about us';
    const hearSaved: SavedAnswer = { id: 'a2', question: hear, section: '', key: savedKey(hear, ''), answer: 'Referral', at: 0 };
    const apply = vi.fn(makeDeps().apply);
    await runInTab(
      makeDeps({
        frames: async () => [{ frameId: 0, url: 'https://a.test/' }],
        prepare: async () => prepared([], { filled: [{ id: 'af-1', label: hear, section: '', source: 'rule' }] }),
        apply,
        savedAnswers: async () => [hearSaved],
      }),
    );
    expect(apply).toHaveBeenCalledWith(0, []);
  });

  it('saved answers are not sent to frames', async () => {
    const seen: unknown[][] = [];
    const prepare = async (...args: unknown[]) => {
      seen.push(args);
      return prepared([]);
    };
    await runInTab(makeDeps({ prepare, savedAnswers: async () => [saved] }));
    expect(seen).toHaveLength(2);
    for (const args of seen) expect(args).toHaveLength(1);
  });

  it('a failing memory read leaves everything to the model', async () => {
    const map = vi.fn(makeDeps().map);
    const log = vi.fn();
    await runInTab(
      makeDeps({
        frames: async () => [{ frameId: 0, url: 'https://a.test/' }],
        prepare: async () => prepared([field('af-1', question)]),
        map,
        log,
        savedAnswers: async () => {
          throw new Error('storage down');
        },
      }),
    );
    expect(map).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith('saved answers unavailable', expect.any(Error));
  });

  describe('fields that an answer reveals', () => {
    const one = { frames: async () => [{ frameId: 0, url: 'https://example.com/apply' }], prepare: async () => prepared([field('af-1')]) };

    it('maps and fills a field that appears after the first pass', async () => {
      const followUp = vi.fn<DispatchDeps['followUp']>().mockResolvedValueOnce(prepared([field('af-9', 'Please identify your race')])).mockResolvedValue(prepared([]));
      const map = vi.fn<DispatchDeps['map']>(async (fields) =>
        fields.map((f): MappingResult => ({ id: f.id, outcome: 'fill', value: { kind: 'text', text: 'v' }, path: 'firstName' })),
      );
      const report = await runInTab(makeDeps({ ...one, followUp, map }));
      expect(map.mock.calls.map(([fields]) => fields.map((f) => f.id))).toEqual([['0:af-1'], ['0:af-9']]);
      expect(report.filled.map((f) => f.id)).toEqual(['af-1', 'af-9']);
      expect(followUp).toHaveBeenCalledTimes(2);
    });

    it('does not look again when the pass filled nothing', async () => {
      const followUp = vi.fn<DispatchDeps['followUp']>(async () => prepared([]));
      const apply: DispatchDeps['apply'] = async (_frameId, results) => ({
        ...emptyReport(),
        toCheck: results.map((r) => ({ id: r.id, label: r.id, section: '', reason: 'r' })),
      });
      await runInTab(makeDeps({ ...one, followUp, apply, map: async (fields) => fields.map((f) => ({ id: f.id, outcome: 'check', reason: 'r' })) }));
      expect(followUp).not.toHaveBeenCalled();
    });

    it('stops after two extra passes even when fields keep appearing', async () => {
      let next = 10;
      const followUp = vi.fn<DispatchDeps['followUp']>(async () => prepared([field(`af-${next++}`)]));
      const report = await runInTab(makeDeps({ ...one, followUp }));
      expect(followUp).toHaveBeenCalledTimes(2);
      expect(report.filled.map((f) => f.id)).toEqual(['af-1', 'af-10', 'af-11']);
    });

    it('keeps the first pass when a follow-up fails', async () => {
      const report = await runInTab(makeDeps({ ...one, followUp: async () => Promise.reject(new Error('gone')) }));
      expect(report.filled.map((f) => f.id)).toEqual(['af-1']);
    });
  });
});
