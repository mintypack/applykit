import type { FillOutcome } from '../types';
import { fillElement } from './fill';
import { fieldElements } from './frame';

const NOT_FOUND: FillOutcome = { ok: false, reason: 'Field not found, run autofill again' };

// Fills a field from the last run with text the owner chose to insert
export async function insertIntoField(id: string, text: string): Promise<FillOutcome> {
  const els = fieldElements(id);
  if (els.length === 0) return NOT_FOUND;
  return fillElement(els, 'text', { kind: 'text', text });
}
