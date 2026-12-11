import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { matchRule } from '../../../src/lib/autofill/rules';
import { scanFields } from '../../../src/lib/autofill/scan';
import { EMPTY_PROFILE } from '../../../src/lib/storage/profile';
import type { FieldKind, Profile, ScannedField } from '../../../src/lib/types';

const profile: Profile = {
  ...EMPTY_PROFILE,
  firstName: 'Ada',
  lastName: 'Lovelace',
  preferredName: 'Addie',
  email: 'ada@example.com',
  phone: '555-0100',
  address: { line1: '1 Main St', city: 'Detroit', state: 'MI', postalCode: '48201', country: 'United States' },
  links: { linkedin: 'https://linkedin.com/in/ada', github: 'https://github.com/ada', portfolio: 'https://ada.dev' },
};

function field(label: string, kind: FieldKind = 'text', options: string[] = [], section = ''): ScannedField {
  return { id: 'af-1', label, kind, options, required: false, maxLength: null, hasValue: false, section, typeable: false };
}

const matches: Array<[string, string, string, string]> = [
  ['First Name', 'firstName', 'Ada', 'Name of first pet'],
  ['Last Name', 'lastName', 'Lovelace', 'Name of last employer'],
  ['Full name', 'fullName', 'Ada Lovelace', 'Reference name'],
  ['Preferred name', 'preferredName', 'Addie', 'Preferred pronouns'],
  ['Email address', 'email', 'ada@example.com', 'Reference email'],
  ['Mobile phone', 'phone', '555-0100', 'Reference phone'],
  ['LinkedIn profile URL', 'links.linkedin', 'https://linkedin.com/in/ada', 'Current company'],
  ['GitHub URL', 'links.github', 'https://github.com/ada', 'Open source contributions'],
  ['Portfolio URL', 'links.portfolio', 'https://ada.dev', 'Company website'],
  ['Address line 1', 'address.line1', '1 Main St', 'What is the address from which you plan on working?'],
  ['City', 'address.city', 'Detroit', 'Capacity'],
  ['State or province', 'address.state', 'MI', 'United States'],
  ['Zip code', 'address.postalCode', '48201', 'Zipline experience'],
  ['Country', 'address.country', 'United States', 'Country of employer'],
];

const EXPECTED: Record<string, string[][]> = {
  custom: [
    ['First Name', 'firstName'],
    ['Full name', 'fullName'],
    ['Email address', 'email'],
    ['Mobile phone', 'phone'],
    ['City', 'address.city'],
    ['Country of residence', 'address.country'],
    ['LinkedIn profile URL', 'links.linkedin'],
    ['Website', 'links.portfolio'],
    ['Website', 'links.portfolio'],
    ['Website', 'links.portfolio'],
    ['Website', 'links.portfolio'],
    ['Resume/CV', 'resume'],
  ],
  greenhouse: [
    ['First Name', 'firstName'],
    ['Last Name', 'lastName'],
    ['Email', 'email'],
    ['Phone', 'phone'],
    ['Resume/CV', 'resume'],
    ['Website', 'links.portfolio'],
    ['LinkedIn Profile', 'links.linkedin'],
  ],
  lever: [
    ['Resume/CV', 'resume'],
    ['Full name', 'fullName'],
    ['Email', 'email'],
    ['Phone', 'phone'],
    ['LinkedIn URL', 'links.linkedin'],
    ['GitHub URL', 'links.github'],
    ['Portfolio URL', 'links.portfolio'],
  ],
};

describe('matchRule', () => {
  it.each(matches)('%s fills %s and ignores its decoy', (label, path, text, decoy) => {
    expect(matchRule(field(label), profile)).toEqual({ path, value: { kind: 'text', text } });
    expect(matchRule(field(decoy), profile)).toBeNull();
  });

  it.each([
    'How many years of mobile development experience do you have?',
    'Describe your experience with GitHub Actions and CI',
    'How did you hear about this role? (LinkedIn, Indeed, other)',
    'Do you have experience with cell-based architecture?',
    'What email tools have you used?',
  ])('leaves the question "%s" to the model', (label) => {
    expect(matchRule(field(label), profile)).toBeNull();
    expect(matchRule(field(label, 'textarea'), profile)).toBeNull();
  });

  it.each([
    ['LinkedIn Profile', 'links.linkedin'],
    ['Email address', 'email'],
    ['Mobile phone', 'phone'],
  ])('still matches the short label "%s"', (label, path) => {
    expect(matchRule(field(label), profile)?.path).toBe(path);
  });

  it.each(['Reference 1', 'Emergency contact', 'Professional references'])(
    'does not fill applicant data into a field in the "%s" section',
    (section) => {
      expect(matchRule(field('Name', 'text', [], section), profile)).toBeNull();
      expect(matchRule(field('Email', 'email', [], section), profile)).toBeNull();
      expect(matchRule(field('Phone', 'tel', [], section), profile)).toBeNull();
    },
  );

  it("Work Preferences is the applicant's section", () => {
    expect(matchRule(field('Email', 'email', [], 'Work Preferences'), profile)?.path).toBe('email');
  });

  it('fills a field in an applicant section', () => {
    expect(matchRule(field('Email', 'email', [], 'Personal information'), profile)?.path).toBe('email');
  });

  it('reads sections from a legend and a heading on a scanned page', () => {
    document.body.innerHTML = `
      <form>
        <h3>Personal information</h3>
        <label for="n0">Name</label><input id="n0">
        <label for="e0">Email</label><input id="e0" type="email">
        <label for="p0">Phone</label><input id="p0" type="tel">
        <fieldset>
          <legend>Reference 1</legend>
          <label for="n1">Name</label><input id="n1">
          <label for="e1">Email</label><input id="e1" type="email">
          <label for="p1">Phone</label><input id="p1" type="tel">
        </fieldset>
        <div><h3>Emergency contact</h3></div>
        <div>
          <label for="n2">Name</label><input id="n2">
          <label for="e2">Email</label><input id="e2" type="email">
          <label for="p2">Phone</label><input id="p2" type="tel">
        </div>
      </form>`;
    const { fields } = scanFields(document, { checkGeometry: false });
    expect(fields.map((f) => f.section)).toEqual([
      'Personal information',
      'Personal information',
      'Personal information',
      'Reference 1',
      'Reference 1',
      'Reference 1',
      'Emergency contact',
      'Emergency contact',
      'Emergency contact',
    ]);
    expect(fields.map((f) => matchRule(f, profile)?.path ?? null)).toEqual([
      'fullName',
      'email',
      'phone',
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it('does not fill a checkbox labelled like an email field', () => {
    expect(matchRule(field('Email me job alerts', 'checkbox'), profile)).toBeNull();
    expect(matchRule(field('Email', 'checkbox'), profile)).toBeNull();
  });

  it.each([
    'Country of citizenship',
    'Country of birth',
    'City of birth',
    'State of birth',
    'Country code',
    'Phone extension',
    'Phone type',
    'Alternate email',
    'Secondary phone',
  ])('does not fill "%s"', (label) => {
    expect(matchRule(field(label), profile)).toBeNull();
    expect(matchRule(field(label, 'select', ['United States', 'MI', 'Michigan']), profile)).toBeNull();
  });

  it('pairs state abbreviations only for the state rule', () => {
    const washington = { ...profile, address: { ...profile.address, city: 'Washington' } };
    expect(matchRule(field('City', 'select', ['WA']), washington)).toBeNull();
  });

  it('matches resume and CV file fields but not cover letters', () => {
    expect(matchRule(field('Resume/CV', 'file'), profile)).toEqual({ path: 'resume', value: { kind: 'resume' } });
    expect(matchRule(field('CV', 'file'), profile)).toEqual({ path: 'resume', value: { kind: 'resume' } });
    expect(matchRule(field('Cover letter', 'file'), profile)).toBeNull();
    expect(matchRule(field('Upload resume or cover letter', 'file'), profile)).toBeNull();
    expect(matchRule(field('Resume', 'text'), profile)).toBeNull();
  });

  it('matches labels with required markers after resolveLabel', () => {
    document.body.innerHTML = `
      <label for="a">First Name *</label><input id="a" type="text">
      <label for="b">Email<br>*</label><input id="b" type="email">`;
    const { fields } = scanFields(document, { checkGeometry: false });
    expect(fields.map((f) => matchRule(f, profile)?.path)).toEqual(['firstName', 'email']);
  });

  it('picks the country option equal to the profile country', () => {
    const result = matchRule(field('Country', 'select', ['Canada', 'united states', 'Mexico']), profile);
    expect(result).toEqual({ path: 'address.country', value: { kind: 'option', option: 'united states' } });
  });

  it('matches a US state in either direction', () => {
    const abbreviated = matchRule(field('State', 'select', ['Ohio', 'Michigan']), profile);
    expect(abbreviated?.value).toEqual({ kind: 'option', option: 'Michigan' });
    const spelledOut = { ...profile, address: { ...profile.address, state: 'Michigan' } };
    expect(matchRule(field('State', 'combobox', ['OH', 'MI']), spelledOut)?.value).toEqual({ kind: 'option', option: 'MI' });
  });

  it('returns null when no option matches the profile value', () => {
    expect(matchRule(field('Country', 'select', ['Canada', 'Mexico']), profile)).toBeNull();
    expect(matchRule(field('Country', 'radio'), profile)).toBeNull();
  });

  it('matchRule does not fill a choice field with no matching option', () => {
    const typeable: ScannedField = { ...field('Country', 'combobox', ['Canada', 'Mexico']), typeable: true };
    expect(matchRule(typeable, profile)).toBeNull();
    expect(matchRule(field('Country', 'combobox', ['Canada', 'Mexico']), profile)).toBeNull();
  });

  it('Country Phone Code is not the phone number', () => {
    expect(matchRule(field('Country Phone Code'), profile)).toBeNull();
    expect(matchRule(field('Country Phone Code', 'combobox', ['+1', '555-0100']), profile)).toBeNull();
  });

  it('returns null when the profile value is empty', () => {
    expect(matchRule(field('Phone'), { ...profile, phone: '' })).toBeNull();
    expect(matchRule(field('Full name'), { ...profile, lastName: '' })).toBeNull();
  });

  it.each(['custom', 'greenhouse', 'lever'])('matches the expected labels in %s.html', (name) => {
    document.documentElement.innerHTML = readFileSync(resolve(__dirname, `../../fixtures/forms/${name}.html`), 'utf8');
    const { fields } = scanFields(document, { checkGeometry: false });
    const matched = fields.flatMap((f) => {
      const result = matchRule(f, profile);
      return result ? [[f.label, result.path]] : [];
    });
    expect(matched).toEqual(EXPECTED[name]);
  });
});

describe('how did you hear', () => {
  const sourceOptions = ['Select One', 'Agency', 'Indeed', 'Linkedin', 'Other'];
  const linkedIn: Profile = { ...profile, jobSource: 'LinkedIn' };

  it('picks Linkedin for LinkedIn', () => {
    const f = field('How Did You Hear About Us?', 'combobox', sourceOptions);
    expect(matchRule(f, linkedIn)).toEqual({ path: 'jobSource', value: { kind: 'option', option: 'Linkedin' } });
  });

  it('fills a text field and survives the question guard', () => {
    expect(matchRule(field('Where did you hear about this role?'), linkedIn)).toEqual({
      path: 'jobSource',
      value: { kind: 'text', text: 'LinkedIn' },
    });
  });

  it('stays pending when no option matches or the source is unset', () => {
    expect(matchRule(field('How did you hear about us?', 'select', ['Agency', 'Other']), linkedIn)).toBeNull();
    expect(matchRule(field('How did you hear about us?', 'select', sourceOptions), profile)).toBeNull();
  });
});
