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
  SavedAnswer,
  ScannedField,
} from '../types';
import { matchSavedAnswer } from './savedAnswers';

export interface DispatchDeps {
  frames(): Promise<{ frameId: number; url: string }[]>;
  prepare(frameId: number): Promise<PrepareResult | null>;
  // Fields that appeared in the frame since it was prepared, handled the same way
  followUp(frameId: number): Promise<PrepareResult | null>;
  apply(frameId: number, results: MappingResult[]): Promise<FrameReport>;
  inject(frameId: number): Promise<void>;
  savedAnswers(): Promise<SavedAnswer[]>;
  map(fields: ScannedField[]): Promise<MappingResult[]>;
  log?(message: string, error: unknown): void;
}

interface PreparedFrame {
  frameId: number;
  report: FrameReport;
  pending: ScannedField[];
  // false when the frame never answered and its report only lists it as unreachable
  reached: boolean;
}

const MODEL_UNAVAILABLE = 'Model not available';
const UNREACHABLE_REASON = 'Applykit could not reach this part of the page';
const TOP_FRAME = 0;
const NO_RECEIVER = 'Receiving end does not exist';
// Passes over the fields that answers revealed, after the first pass
const MAX_FOLLOW_UPS = 2;

function parseUrl(url: string): URL | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : null;
  } catch {
    return null;
  }
}

// True when no content script listens in the frame, as opposed to a listener that failed
function isMissingReceiver(error: unknown): boolean {
  return error instanceof Error && error.message.includes(NO_RECEIVER);
}

const CANT_RUN: CheckItem = { id: '', label: 'This page', section: '', reason: "Applykit can't run on this page" };

function unreachable(item: CheckItem): Omit<PreparedFrame, 'frameId'> {
  return { report: { filled: [], toCheck: [item], questions: [] }, pending: [], reached: false };
}

function unreachableItem(frameId: number, host: string): CheckItem {
  return frameId === TOP_FRAME ? CANT_RUN : { id: '', label: `Embedded frame on ${host}`, section: '', reason: UNREACHABLE_REASON };
}

// Prepares one frame, re-injecting the content script and retrying once when none answers
async function prepareFrame(deps: DispatchDeps, frameId: number, url: string): Promise<Omit<PreparedFrame, 'frameId'> | null> {
  try {
    const result = await deps.prepare(frameId);
    return result && { ...result, reached: true };
  } catch (error) {
    deps.log?.(`frame ${frameId}: prepare failed`, error);
    const parsed = parseUrl(url);
    // about:blank and srcdoc child frames stay silent; a top frame Applykit cannot enter is reported
    if (!parsed) return frameId === TOP_FRAME ? unreachable(CANT_RUN) : null;
    if (!isMissingReceiver(error)) return unreachable(unreachableItem(frameId, parsed.host));
    try {
      await deps.inject(frameId);
      const result = await deps.prepare(frameId);
      return result && { ...result, reached: true };
    } catch (retryError) {
      deps.log?.(`frame ${frameId}: inject or retry failed`, retryError);
      return unreachable(unreachableItem(frameId, parsed.host));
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

interface Totals {
  filled: Framed<FilledField>[];
  toCheck: Framed<CheckItem>[];
  questions: Framed<QuestionItem>[];
  errors: ErrorLine[];
}

// Answers the pending fields of the given frames from saved answers and the model, fills them, and adds every outcome to the totals
async function mapAndApply(deps: DispatchDeps, round: PreparedFrame[], answers: SavedAnswer[], totals: Totals): Promise<void> {
  // Saved answers fill the pending fields they match; only the rest goes to the model
  const resultsByFrame = new Map<number, MappingResult[]>();
  const pendingFields: ScannedField[] = [];
  for (const { frameId, pending } of round) {
    for (const f of pending) {
      const value = matchSavedAnswer(f, answers);
      if (value) {
        const saved: MappingResult = { id: f.id, outcome: 'fill', value, path: 'saved', source: 'saved' };
        resultsByFrame.set(frameId, [...(resultsByFrame.get(frameId) ?? []), saved]);
      } else {
        pendingFields.push({ ...f, id: `${frameId}:${f.id}` });
      }
    }
  }
  let results: MappingResult[] = [];
  if (pendingFields.length > 0) {
    try {
      results = await deps.map(pendingFields);
    } catch (error) {
      deps.log?.('model call failed', error);
      totals.errors.push(errorLine(error));
      results = pendingFields.map((f) => ({ id: f.id, outcome: 'check', reason: MODEL_UNAVAILABLE }));
    }
  }

  for (const result of results) {
    const split = splitPrefixed(result.id);
    if (!split) {
      deps.log?.(`model returned an id without a frame prefix: ${result.id}`, null);
      continue;
    }
    const { frameId, id } = split;
    resultsByFrame.set(frameId, [...(resultsByFrame.get(frameId) ?? []), { ...result, id }]);
  }

  for (const { frameId, report, reached } of round) {
    const reports = [report];
    if (reached) {
      try {
        reports.push(await deps.apply(frameId, resultsByFrame.get(frameId) ?? []));
      } catch (error) {
        deps.log?.(`frame ${frameId}: apply failed`, error);
        reports.push({
          filled: [],
          toCheck: [{ id: '', label: 'Fields in this frame', section: '', reason: 'Applykit could not fill the rest of this part of the page' }],
          questions: [],
        });
      }
    }
    for (const r of reports) {
      totals.filled.push(...withFrame(frameId, r.filled));
      totals.toCheck.push(...withFrame(frameId, r.toCheck));
      totals.questions.push(...withFrame(frameId, r.questions));
    }
  }
}

// The frames where fields appeared since the last pass, with what a rule already filled there and what is still pending
async function followUps(deps: DispatchDeps, frames: PreparedFrame[]): Promise<PreparedFrame[]> {
  const round: PreparedFrame[] = [];
  for (const { frameId, reached } of frames) {
    if (!reached) continue;
    try {
      const result = await deps.followUp(frameId);
      const found = result && result.pending.length + result.report.filled.length + result.report.toCheck.length > 0;
      if (found) round.push({ frameId, ...result, reached: true });
    } catch (error) {
      deps.log?.(`frame ${frameId}: follow-up failed`, error);
    }
  }
  return round;
}

export async function runInTab(deps: DispatchDeps): Promise<AutofillReport> {
  const frames = await deps.frames();
  const prepared: PreparedFrame[] = [];
  for (const { frameId, url } of frames) {
    const result = await prepareFrame(deps, frameId, url);
    if (result) prepared.push({ frameId, ...result });
  }

  let answers: SavedAnswer[] = [];
  try {
    answers = await deps.savedAnswers();
  } catch (error) {
    deps.log?.('saved answers unavailable', error);
  }

  const totals: Totals = { filled: [], toCheck: [], questions: [], errors: [] };
  let round = prepared;
  for (let pass = 0; round.length > 0; pass++) {
    const filledBefore = totals.filled.length;
    await mapAndApply(deps, round, answers, totals);
    // Only an answer that went in can reveal another field
    if (pass === MAX_FOLLOW_UPS || totals.filled.length === filledBefore) break;
    round = await followUps(deps, prepared);
  }

  return { ...totals, at: Date.now() };
}
