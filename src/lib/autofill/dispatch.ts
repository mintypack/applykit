import { LlmError } from '../llm/client';
import type {
  AutofillReport,
  CheckItem,
  ErrorLine,
  FilledField,
  FrameReport,
  Framed,
  MappingResult,
  PrepareResult,
  QuestionItem,
  ScannedField,
} from '../types';

export interface DispatchDeps {
  frames(): Promise<{ frameId: number; url: string }[]>;
  prepare(frameId: number): Promise<PrepareResult | null>;
  apply(frameId: number, results: MappingResult[]): Promise<FrameReport>;
  inject(frameId: number): Promise<void>;
  map(fields: ScannedField[]): Promise<MappingResult[]>;
  log?(message: string, error: unknown): void;
}

interface PreparedFrame {
  frameId: number;
  report: FrameReport;
  pending: ScannedField[];
}

const MODEL_UNAVAILABLE = 'Model not available';
const UNREACHABLE_REASON = 'Applykit could not reach this part of the page';

function parseUrl(url: string): URL | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : null;
  } catch {
    return null;
  }
}

// Prepares one frame, re-injecting the content script and retrying once when it does not answer
async function prepareFrame(deps: DispatchDeps, frameId: number, url: string): Promise<PrepareResult | null> {
  try {
    return await deps.prepare(frameId);
  } catch (error) {
    deps.log?.(`frame ${frameId}: prepare failed`, error);
    const parsed = parseUrl(url);
    if (!parsed) return null;
    try {
      await deps.inject(frameId);
      return await deps.prepare(frameId);
    } catch (retryError) {
      deps.log?.(`frame ${frameId}: inject or retry failed`, retryError);
      return {
        report: {
          filled: [],
          toCheck: [{ id: '', label: `Embedded frame on ${parsed.host}`, reason: UNREACHABLE_REASON }],
          questions: [],
        },
        pending: [],
      };
    }
  }
}

function splitPrefixed(id: string): { frameId: number; id: string } | null {
  const colon = id.indexOf(':');
  if (colon < 0) return null;
  const frameId = Number(id.slice(0, colon));
  return Number.isNaN(frameId) ? null : { frameId, id: id.slice(colon + 1) };
}

function errorLine(error: unknown): ErrorLine {
  if (error instanceof LlmError) return error.hint ? { message: error.message, hint: error.hint } : { message: error.message };
  return { message: "Couldn't reach the model" };
}

function withFrame<T extends object>(frameId: number, items: T[]): Framed<T>[] {
  return items.map((item) => ({ ...item, frameId }));
}

export async function runInTab(tabId: number, resumeId: string | null, deps: DispatchDeps): Promise<AutofillReport> {
  const frames = await deps.frames();
  const prepared: PreparedFrame[] = [];
  for (const { frameId, url } of frames) {
    const result = await prepareFrame(deps, frameId, url);
    if (result) prepared.push({ frameId, ...result });
  }

  const pendingFields = prepared.flatMap(({ frameId, pending }) => pending.map((f) => ({ ...f, id: `${frameId}:${f.id}` })));
  const errors: ErrorLine[] = [];
  let results: MappingResult[] = [];
  if (pendingFields.length > 0) {
    try {
      results = await deps.map(pendingFields);
    } catch (error) {
      deps.log?.('model call failed', error);
      errors.push(errorLine(error));
      results = pendingFields.map((f) => ({ id: f.id, outcome: 'check', reason: MODEL_UNAVAILABLE }));
    }
  }

  const resultsByFrame = new Map<number, MappingResult[]>();
  for (const result of results) {
    const split = splitPrefixed(result.id);
    if (!split) {
      deps.log?.(`model returned an id without a frame prefix: ${result.id}`, null);
      continue;
    }
    const { frameId, id } = split;
    resultsByFrame.set(frameId, [...(resultsByFrame.get(frameId) ?? []), { ...result, id }]);
  }

  const filled: Framed<FilledField>[] = [];
  const toCheck: Framed<CheckItem>[] = [];
  const questions: Framed<QuestionItem>[] = [];
  for (const { frameId, report, pending } of prepared) {
    const reports = [report];
    if (pending.length > 0) {
      try {
        reports.push(await deps.apply(frameId, resultsByFrame.get(frameId) ?? []));
      } catch (error) {
        deps.log?.(`frame ${frameId}: apply failed`, error);
        reports.push({
          filled: [],
          toCheck: [{ id: '', label: 'Fields in this frame', reason: 'Applykit could not fill the rest of this part of the page' }],
          questions: [],
        });
      }
    }
    for (const r of reports) {
      filled.push(...withFrame(frameId, r.filled));
      toCheck.push(...withFrame(frameId, r.toCheck));
      questions.push(...withFrame(frameId, r.questions));
    }
  }

  const seen = new Set<string>();
  const uniqueErrors = errors.filter((e) => {
    const key = `${e.message}\n${e.hint ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return { filled, toCheck, questions, errors: uniqueErrors, at: Date.now() };
}
