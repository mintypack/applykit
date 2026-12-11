import { describe, expect, it } from 'vitest';
import { matchesAnyRule } from '../../../src/lib/autofill/rules';
import { canSave, matchSavedAnswer, normalizeQuestion, normalizeSection, savedKey } from '../../../src/lib/autofill/savedAnswers';
import type { SavedAnswer, ScannedField } from '../../../src/lib/types';

function field(overrides: Partial<ScannedField> = {}): ScannedField {
  return {
    id: 'af-1',
    label: 'Are you open to relocation?',
    kind: 'text',
    options: [],
    required: false,
    maxLength: null,
    hasValue: false,
    section: 'Application Questions',
    typeable: false,
    ...overrides,
  };
}

function answer(label: string, section: string, text: string): SavedAnswer {
  return { id: 'a1', question: label, section, key: savedKey(label, section), answer: text, at: 0 };
}

describe('normalizing', () => {
  it('normalizes required markers and punctuation', () => {
    expect(normalizeQuestion('  Are you   OPEN to relocation? *')).toBe('are you open to relocation');
    expect(normalizeQuestion('Pronouns (required)')).toBe('pronouns');
  });

  it('a page counter in the section does not change the key', () => {
    expect(normalizeSection('Application Questions 1 of 2')).toBe(normalizeSection('Application Questions'));
    expect(savedKey('Pronouns?', 'Application Questions 1 of 2')).toBe(savedKey('Pronouns?', 'Application Questions'));
  });
});

describe('canSave', () => {
  it('Phone Device Type can be learned', () => {
    const f = field({ label: 'Phone Device Type', section: '', kind: 'select' });
    expect(matchesAnyRule(f)).toBe(false);
    expect(canSave(f)).toBe(true);
  });

  it('a how-did-you-hear pick is learned when the source had no option', () => {
    const f = field({ label: 'How did you hear about us', kind: 'select', section: '' });
    expect(matchesAnyRule(f)).toBe(false);
    expect(canSave(f)).toBe(true);
  });

  it('rule fields, other people, rows, sensitive and unfit kinds cannot be saved', () => {
    expect(canSave(field({ label: 'Last Name' }))).toBe(false);
    expect(canSave(field({ label: 'Full name', section: 'References' }))).toBe(false);
    expect(canSave(field({ id: 'row-1-title', label: 'Job Title Here' }))).toBe(false);
    expect(canSave(field({ label: 'Social Security Number' }))).toBe(false);
    expect(canSave(field({ kind: 'textarea' }))).toBe(false);
    expect(canSave(field({ kind: 'checkbox' }))).toBe(false);
  });
});

describe('matchSavedAnswer', () => {
  const saved = [answer('Are you open to relocation?', 'Application Questions', 'Yes')];

  it('fills text from a saved answer', () => {
    expect(matchSavedAnswer(field(), saved)).toEqual({ kind: 'text', text: 'Yes' });
  });

  it('a rule wins over a saved answer', () => {
    const rules = [answer('Last Name', 'Application Questions', 'Smith')];
    expect(matchSavedAnswer(field({ label: 'Last Name' }), rules)).toBeNull();
  });

  it('an answer learned inside References does not fill the applicant field', () => {
    const refs = [answer('Name', 'References', 'Bob')];
    expect(matchSavedAnswer(field({ label: 'Name', section: '' }), refs)).toBeNull();
    expect(matchSavedAnswer(field({ label: 'Name', section: 'References' }), refs)).toBeNull();
  });

  it('the same label in another section does not match', () => {
    expect(matchSavedAnswer(field({ section: 'Other Questions' }), saved)).toBeNull();
  });

  it('an unlabelled field is never matched', () => {
    const blank = [answer('', 'Application Questions', 'x')];
    expect(matchSavedAnswer(field({ label: '' }), blank)).toBeNull();
  });

  it('a one-word label is never matched', () => {
    const one = [answer('Pronouns', 'Application Questions', 'they')];
    expect(matchSavedAnswer(field({ label: 'Pronouns' }), one)).toBeNull();
  });

  it('a one-word question is matched', () => {
    const one = [answer('Pronouns?', 'Application Questions', 'they/them')];
    expect(matchSavedAnswer(field({ label: 'Pronouns?' }), one)).toEqual({ kind: 'text', text: 'they/them' });
  });

  it('a one-word question with a required marker is matched', () => {
    const one = [answer('Pronouns?', 'Application Questions', 'they/them')];
    expect(matchSavedAnswer(field({ label: 'Pronouns?*' }), one)).toEqual({ kind: 'text', text: 'they/them' });
    expect(matchSavedAnswer(field({ label: 'Pronouns? (required)' }), one)).toEqual({ kind: 'text', text: 'they/them' });
  });

  it('a digits-only saved answer is never filled', () => {
    const digits = [answer('Are you open to relocation?', 'Application Questions', '12345678')];
    expect(matchSavedAnswer(field(), digits)).toBeNull();
  });

  it('textarea never matches a saved answer', () => {
    expect(matchSavedAnswer(field({ kind: 'textarea' }), saved)).toBeNull();
  });

  it('a choice field resolves the answer to an option, exactly then ignoring case', () => {
    const choice = field({ kind: 'select', options: ['yes', 'Yes', 'No'] });
    expect(matchSavedAnswer(choice, saved)).toEqual({ kind: 'option', option: 'Yes' });
    expect(matchSavedAnswer(field({ kind: 'radio', options: ['YES', 'No'] }), saved)).toEqual({ kind: 'option', option: 'YES' });
    expect(matchSavedAnswer(field({ kind: 'select', options: ['Maybe', 'No'] }), saved)).toBeNull();
  });
});
