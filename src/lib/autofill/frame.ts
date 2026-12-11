import type { CheckItem, FilledField, FillOutcome, FillValue, FrameReport, MappingResult, PrepareResult, Profile, ResumePdfWire, ScannedField } from '../types';
import { fillElement } from './fill';
import { labelForText } from './labels';
import { armLearning, disarmLearning, type OnLearn } from './learn';
import { probeFields } from './probe';
import { matchRule } from './rules';
import { mergeScan, scanFields, type ScanOptions, type ScanResult } from './scan';
import { isWorkday } from './workday/detect';
import { fillRows, ROW_SECTIONS } from './workday/rows';
import { fillWidget, ownerOnlyReason, scanExtra, workdayLabel } from './workday/widgets';

export interface PrepareInput {
  profile: Profile;
  resumeId: string | null;
  getResume: (id: string) => Promise<ResumePdfWire | null>;
  scanOptions?: Partial<ScanOptions>;
}

const CAPTCHA_SRC = /recaptcha|hcaptcha|challenges\.cloudflare\.com/;
export const ACCENT = 'oklch(0.76 0.08 185)';
const HIGHLIGHT_MS = 2000;
const CHANGED_BY_PROBE = 'Opening this list changed it. Check the value.';
// A box whose own label agrees to terms or a privacy policy
const TERMS = /\bI (agree|accept)\b.*\b(terms|privacy policy)\b/i;

let scan: ScanResult | null = null;
let workday = false;
// Ids prepare left to check, so apply can arm them for learning with its own
let preparedCheckIds: string[] = [];

function emptyReport(): FrameReport {
  return { filled: [], toCheck: [], questions: [] };
}

function resumeToFile(pdf: ResumePdfWire): File {
  const binary = atob(pdf.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], pdf.name, { type: pdf.type });
}

function checkItem(field: ScannedField, reason: string): CheckItem {
  return { id: field.id, label: field.label, section: field.section, kind: field.kind, reason };
}

function failureReason(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Could not fill this field';
}

// Fills one field and records the outcome in the report
async function fillAndRecord(
  field: ScannedField,
  value: FillValue,
  source: FilledField['source'],
  report: FrameReport,
  resumeFile?: File,
): Promise<boolean> {
  const els = scan?.elements.get(field.id) ?? [];
  const widget = workday ? fillWidget(field, els, value) : null;
  const outcome = await (widget ?? fillElement(els, field.kind, value, resumeFile)).catch(
    (error: unknown): FillOutcome => ({ ok: false, reason: failureReason(error) }),
  );
  if (!outcome.ok) {
    report.toCheck.push(checkItem(field, outcome.reason));
    return false;
  }
  report.filled.push({ id: field.id, label: field.label, section: field.section, kind: field.kind, source });
  return true;
}

// Ticks a single checkbox whose own label[for] agrees to terms; never unticks. False when the field is not such a box.
async function tickTerms(field: ScannedField, report: FrameReport): Promise<boolean> {
  const els = scan?.elements.get(field.id) ?? [];
  const box = els[0];
  if (field.kind !== 'checkbox' || els.length !== 1 || !box) return false;
  const ownLabel = labelForText(box);
  if (!TERMS.test(ownLabel)) return false;
  const outcome = await fillElement(els, 'checkbox', { kind: 'check', checked: true });
  if (outcome.ok) report.filled.push({ id: field.id, label: `Ticked: ${ownLabel}`, section: field.section, kind: field.kind, source: 'rule' });
  else report.toCheck.push(checkItem(field, outcome.reason));
  return true;
}

// The scan without fields inside the Workday row sections or on elements the row module owns
function withoutRows(scanned: ScanResult, owned: Set<Element>): ScanResult {
  const fields = scanned.fields.filter((field) => {
    const els = scanned.elements.get(field.id) ?? [];
    return !els.some((el) => owned.has(el) || el.closest(ROW_SECTIONS));
  });
  return { fields, elements: new Map(fields.map((field) => [field.id, scanned.elements.get(field.id) ?? []])) };
}

export async function prepareFrame(input: PrepareInput): Promise<PrepareResult> {
  disarmLearning();
  preparedCheckIds = [];
  workday = isWorkday(document);
  const rows = workday ? await fillRows(document, input.profile) : null;
  const generic = scanFields(document, input.scanOptions);
  const extra = workday ? scanExtra(document) : null;
  const merged = extra ? mergeScan(generic, extra, workdayLabel) : generic;
  const scanned = rows ? withoutRows(merged, rows.owned) : merged;
  const probed = await probeFields(scanned.fields, scanned.elements, extra?.owned ?? new Set());
  // The registry holds the row fields too, so frame:show reaches them
  scan = { fields: probed.fields, elements: new Map([...scanned.elements, ...(rows?.elements ?? [])]) };
  const report = rows?.report ?? emptyReport();
  const pending: ScannedField[] = [];
  let resumeFile: Promise<File | undefined> | null = null;

  for (const field of scan.fields) {
    if (field.hasValue) continue;
    if (probed.changed.includes(field.id)) {
      report.toCheck.push(checkItem(field, CHANGED_BY_PROBE));
      continue;
    }
    const ownerOnly = workday ? ownerOnlyReason(field, scan.elements.get(field.id) ?? []) : null;
    if (ownerOnly) {
      report.toCheck.push(checkItem(field, ownerOnly));
      continue;
    }
    const match = matchRule(field, input.profile);
    if (!match) {
      if (!(await tickTerms(field, report))) pending.push(field);
      continue;
    }
    if (match.value.kind === 'resume') {
      const { resumeId, getResume } = input;
      resumeFile ??= resumeId === null ? Promise.resolve(undefined) : getResume(resumeId).then((pdf) => (pdf ? resumeToFile(pdf) : undefined));
      let file: File | undefined;
      try {
        file = await resumeFile;
      } catch (error) {
        report.toCheck.push(checkItem(field, failureReason(error)));
        continue;
      }
      if (!file) {
        report.toCheck.push(checkItem(field, 'No resume selected'));
        continue;
      }
      await fillAndRecord(field, match.value, 'rule', report, file);
      continue;
    }
    await fillAndRecord(field, match.value, 'rule', report);
  }

  const hasCaptcha = Array.from(document.querySelectorAll('iframe')).some((frame) => CAPTCHA_SRC.test(frame.getAttribute('src') ?? ''));
  if (hasCaptcha) report.toCheck.push({ id: '', label: 'Captcha', section: '', reason: 'Solve this one yourself' });
  preparedCheckIds = report.toCheck.map((item) => item.id);
  return { report, pending };
}

// Fills the mapped fields, then arms learning on those the model or a saved answer filled and those left to check
export async function applyMapping(results: MappingResult[], onLearn: OnLearn): Promise<FrameReport> {
  const report = emptyReport();
  if (!scan) return report;
  const fieldsById = new Map(scan.fields.map((field) => [field.id, field]));

  for (const result of results) {
    const field = fieldsById.get(result.id);
    if (!field) continue;
    if (result.outcome === 'question') {
      report.questions.push({ id: field.id, label: field.label, maxLength: field.maxLength });
    } else if (result.outcome === 'check') {
      report.toCheck.push(checkItem(field, result.reason));
    } else {
      const filled = await fillAndRecord(field, result.value, result.source ?? 'llm', report);
      if (filled && result.review) report.toCheck.push(checkItem(field, result.review));
    }
  }
  const learnable = new Set([
    ...preparedCheckIds,
    ...report.toCheck.map((item) => item.id),
    ...report.filled.filter((item) => item.source !== 'rule').map((item) => item.id),
  ]);
  const registry = scan;
  armLearning(
    registry.fields.filter((field) => learnable.has(field.id)).map((field) => ({ field, els: registry.elements.get(field.id) ?? [] })),
    onLearn,
  );
  return report;
}

// The elements of a field from the last run, or an empty list when the id is unknown
export function fieldElements(id: string): Element[] {
  return scan?.elements.get(id) ?? [];
}

// Scrolls a scanned field into view and outlines it briefly
export function showField(id: string): void {
  const el = scan?.elements.get(id)?.[0];
  if (!(el instanceof HTMLElement)) return;
  el.scrollIntoView({ block: 'center' });
  const previous = el.style.outline;
  el.style.outline = `2px solid ${ACCENT}`;
  setTimeout(() => {
    el.style.outline = previous;
  }, HIGHLIGHT_MS);
}
