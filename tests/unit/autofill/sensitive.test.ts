import { describe, expect, it } from 'vitest';
import { isSensitive } from '../../../src/lib/autofill/sensitive';
import type { FieldKind } from '../../../src/lib/types';

describe('isSensitive', () => {
  const neverKinds: FieldKind[] = ['email', 'tel', 'date', 'number', 'textarea', 'checkbox', 'checkboxGroup', 'file', 'monthYear'];
  it.each(neverKinds)('kind %s is sensitive', (kind) => {
    expect(isSensitive({ kind, label: 'Favorite color' })).toBe(true);
  });

  const labels = [
    'Password',
    'Passcode',
    'SSN',
    'Social Security Number',
    'Date of birth',
    'Birthdate',
    'Birth date',
    'DOB',
    'One-time code',
    'Verification code',
    'OTP',
    'PIN',
    'Security question',
    'Security answer',
    'Bank name',
    'Routing number',
    'Account number',
    'Card number',
    'CVV',
    "Driver's license",
    'Drivers licence',
    'Passport number',
  ];
  it.each(labels)('label %s is sensitive', (label) => {
    expect(isSensitive({ kind: 'text', label })).toBe(true);
  });

  it('a value of 4 or more digits is sensitive', () => {
    expect(isSensitive({ kind: 'text', label: 'Favorite color', value: '1234' })).toBe(true);
    expect(isSensitive({ kind: 'text', label: 'Favorite color', value: '12345678' })).toBe(true);
    expect(isSensitive({ kind: 'text', label: 'Favorite color', value: ' 12345 ' })).toBe(true);
  });

  it('a plain answer passes', () => {
    expect(isSensitive({ kind: 'text', label: 'Favorite color', value: 'blue' })).toBe(false);
    expect(isSensitive({ kind: 'text', label: 'Years of experience', value: '123' })).toBe(false);
    expect(isSensitive({ kind: 'select', label: 'Preferred office' })).toBe(false);
  });
});
