import type { FieldKind, FillValue, SavedAnswer, ScannedField } from '../types';
import { matchesAnyRule, OTHER_PERSON_SECTION } from './rules';
import { isSensitive } from './sensitive';

// The longest answer learned from an edit
export const MAX_LEARNED_LENGTH = 200;
const CHOICE_KINDS: FieldKind[] = ['select', 'radio', 'combobox'];
const MIN_LABEL_WORDS = 2;
const WORKDAY_ROW_PREFIX = 'row-';

// Removes required markers such as "*" and "(required)"
function stripRequiredMarkers(text: string): string {
  return text.replace(/\(required\)/gi, ' ').replace(/\*/g, ' ');
}

export function normalizeQuestion(text: string): string {
  return stripRequiredMarkers(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Drops page counters such as "1 of 2" so a multi-page section keeps one key
export function normalizeSection(text: string): string {
  return normalizeQuestion(text).replace(/\b\d+ of \d+\b/g, '').replace(/\s+/g, ' ').trim();
}

export function savedKey(label: string, section: string): string {
  return `${normalizeSection(section)} | ${normalizeQuestion(label)}`;
}

export function canSave(field: { id: string; kind: FieldKind; label: string; section: string }): boolean {
  const label = stripRequiredMarkers(field.label).trim();
  if (label === '') return false;
  if (label.split(/\s+/).length < MIN_LABEL_WORDS && !label.endsWith('?')) return false;
  if (OTHER_PERSON_SECTION.test(field.section)) return false;
  if (field.id.startsWith(WORKDAY_ROW_PREFIX)) return false;
  if (matchesAnyRule(field)) return false;
  return !isSensitive({ kind: field.kind, label: field.label });
}

function resolveOption(options: string[], answer: string): string | null {
  const exact = options.find((option) => option === answer);
  if (exact !== undefined) return exact;
  const wanted = answer.trim().toLowerCase();
  return options.find((option) => option.trim().toLowerCase() === wanted) ?? null;
}

export function matchSavedAnswer(field: ScannedField, answers: SavedAnswer[]): FillValue | null {
  if (!canSave(field)) return null;
  const key = savedKey(field.label, field.section);
  const saved = answers.find((a) => a.key === key);
  if (!saved || isSensitive({ kind: field.kind, label: field.label, value: saved.answer })) return null;
  if (!CHOICE_KINDS.includes(field.kind)) return { kind: 'text', text: saved.answer };
  const option = resolveOption(field.options, saved.answer);
  return option === null ? null : { kind: 'option', option };
}
