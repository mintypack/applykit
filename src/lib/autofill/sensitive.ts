import type { FieldKind } from '../types';

export const SENSITIVE_LABEL =
  /password|passcode|\bssn\b|social security|date of birth|birth ?date|\bdob\b|one[- ]?time|verification code|\botp\b|\bpin\b|security (question|answer)|bank|routing|account number|card number|cvv|driver'?s? licen[cs]e|passport/i;

// Kinds whose values are personal details, free prose or not a single answer
const NEVER_LEARNED_KINDS: FieldKind[] = ['email', 'tel', 'date', 'number', 'textarea', 'checkbox', 'checkboxGroup', 'file', 'monthYear'];
const LONG_DIGITS = /^\d{4,}$/;

export function isSensitive(input: { kind: FieldKind; label: string; value?: string }): boolean {
  if (NEVER_LEARNED_KINDS.includes(input.kind)) return true;
  if (SENSITIVE_LABEL.test(input.label)) return true;
  return input.value !== undefined && LONG_DIGITS.test(input.value.trim());
}
