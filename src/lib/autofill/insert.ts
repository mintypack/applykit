import type { FillOutcome } from '../types';
import { fillElement } from './fill';
import { fieldElements } from './frame';
import { FIELD_NOT_FOUND } from './notFound';

const NOT_FOUND: FillOutcome = { ok: false, reason: FIELD_NOT_FOUND };

// Fills a field from the last run with text the owner chose to insert; a field no longer on the page is not found
export async function insertIntoField(id: string, text: string): Promise<FillOutcome> {
  const els = fieldElements(id);
  if (!els[0]?.isConnected) return NOT_FOUND;
  return fillElement(els, 'text', { kind: 'text', text });
}
