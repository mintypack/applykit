import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { chatJson } from '../../../src/lib/llm/client';
import { buildMappingPrompt, mapWithLlm, validateMapping } from '../../../src/lib/autofill/mapping';
import { EMPTY_PROFILE } from '../../../src/lib/storage/profile';
import type { FieldKind, Profile, ScannedField } from '../../../src/lib/types';

vi.mock('../../../src/lib/llm/client', () => ({ chatJson: vi.fn() }));

const profile: Profile = {
  ...EMPTY_PROFILE,
  firstName: 'Ada',
  lastName: 'Lovelace',
  address: { line1: '1 Main St', city: 'Detroit', state: 'MI', postalCode: '48201', country: 'United States' },
  workAuth: { authorizedUS: true, sponsorship: 'no' },
  eeo: { ...EMPTY_PROFILE.eeo, gender: 'Prefer not to say' },
  skills: ['Python', 'TypeScript'],
};

function field(id: string, label: string, kind: FieldKind = 'text', options: string[] = [], typeable = false): ScannedField {
  return { id, label, kind, options, required: false, maxLength: null, hasValue: false, section: '', typeable };
}

function run(raw: unknown, fields: ScannedField[], p: Profile = profile) {
  return validateMapping({ fields: raw }, fields, p);
}

describe('validateMapping', () => {
  it('resolves a valid fill from the profile', () => {
    const results = run([{ id: 'af-1', action: 'fill', path: 'address.city' }], [field('af-1', 'City')]);
    expect(results).toEqual([
      { id: 'af-1', outcome: 'fill', value: { kind: 'text', text: 'Detroit' }, path: 'address.city' },
    ]);
  });

  it('fills a combobox with no listed options as text', () => {
    const results = run(
      [{ id: 'af-1', action: 'fill', path: 'address.country' }],
      [field('af-1', 'Country', 'combobox', [])],
    );
    expect(results).toEqual([
      {
        id: 'af-1',
        outcome: 'fill',
        value: { kind: 'text', text: 'United States', alternatives: ['United States of America', 'USA', 'US'] },
        path: 'address.country',
      },
    ]);
  });

  it('gives the city of a lazy combobox the regions that tell it from its namesakes', () => {
    const p = { ...profile, address: { ...profile.address, city: 'San Francisco', state: 'CA', country: 'United States' } };
    const results = run([{ id: 'af-1', action: 'fill', path: 'address.city' }], [field('af-1', 'Location (City)', 'combobox', [])], p);
    expect(results[0]).toMatchObject({
      outcome: 'fill',
      value: { kind: 'text', text: 'San Francisco', within: ['CA', 'California', 'United States', 'United States of America', 'USA', 'US'] },
    });
  });

  it('picks the country listed under another of its names or with its dial code', () => {
    const pick = (options: string[]) =>
      run([{ id: 'af-1', action: 'fill', path: 'address.country' }], [field('af-1', 'Country', 'select', options)])[0];
    expect(pick(['United States of America', 'United States Minor Outlying Islands'])).toMatchObject({
      value: { kind: 'option', option: 'United States of America' },
    });
    expect(pick(['United States +1', 'United States Minor Outlying Islands +1'])).toMatchObject({ value: { kind: 'option', option: 'United States +1' } });
  });

  it('answers a Yes or No question drawn as checkboxes', () => {
    const results = run(
      [{ id: 'af-1', action: 'fill', path: 'workAuth.needsSponsorshipEver' }],
      [field('af-1', 'Will you now or in the future require sponsorship?', 'checkboxGroup', ['Yes', 'No'])],
    );
    expect(results[0]).toMatchObject({ outcome: 'fill', value: { kind: 'option', option: 'No' } });
  });

  it('offers the education paths only when the profile has an education entry', () => {
    const index = (p: Profile) => (buildMappingPrompt([], p)[1]?.content ?? '').split('\n\n')[0] ?? '';
    const degree = { school: 'State U', degree: 'BS', field: 'Computer Science', start: '2017-09', end: '2021-05', gpa: '' };
    expect(index({ ...profile, education: [degree] })).toMatch(/\nschool\ndegree\nfieldOfStudy\ngraduationYear\n/);
    expect(index({ ...profile, education: [] })).not.toContain('school');
    const results = run(
      [{ id: 'af-1', action: 'fill', path: 'school' }],
      [field('af-1', 'What college did you attend?', 'select', ['State U - Main Campus', 'Other U'])],
      { ...profile, education: [degree] },
    );
    expect(results[0]).toMatchObject({ outcome: 'fill', value: { kind: 'option', option: 'State U - Main Campus' } });
  });

  it('counts a long option list in the prompt instead of listing it', () => {
    const long = Array.from({ length: 41 }, (_, i) => `School ${i}`);
    const prompt = buildMappingPrompt([field('af-1', 'School', 'select', long), field('af-2', 'Degree', 'select', ['BS', 'MS'])], profile);
    const user = prompt[1]?.content ?? '';
    expect(user).toContain('"optionCount":41');
    expect(user).not.toContain('School 3');
    expect(user).toContain('"options":["BS","MS"]');
  });

  it('resolves fill on a select with options to the form option', () => {
    const results = run(
      [{ id: 'af-1', action: 'fill', path: 'address.country' }],
      [field('af-1', 'Country', 'select', ['Canada', 'United States'])],
    );
    expect(results).toEqual([
      { id: 'af-1', outcome: 'fill', value: { kind: 'option', option: 'United States' }, path: 'address.country' },
    ]);
  });

  it('checks fill on a select when no option matches the profile value', () => {
    const results = run(
      [{ id: 'af-1', action: 'fill', path: 'address.country' }],
      [field('af-1', 'Country', 'select', ['Canada', 'Mexico'])],
    );
    expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: "Profile value isn't one of the options" }]);
  });

  it('mapFill types a model answer missing from a typeable combobox', () => {
    const results = run(
      [{ id: 'af-1', action: 'fill', path: 'address.state' }],
      [field('af-1', 'State', 'combobox', ['Ohio', 'Oregon'], true)],
    );
    expect(results).toEqual([
      { id: 'af-1', outcome: 'fill', value: { kind: 'text', text: 'MI', alternatives: ['Michigan'] }, path: 'address.state' },
    ]);
  });

  it('a non-typeable dropdown with no matching option goes to check', () => {
    const results = run(
      [{ id: 'af-1', action: 'fill', path: 'address.country' }],
      [field('af-1', 'Country', 'combobox', ['Canada', 'Mexico'])],
    );
    expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: "Profile value isn't one of the options" }]);
  });

  it('resolves a state abbreviation to the spelled-out option', () => {
    const results = run(
      [{ id: 'af-1', action: 'fill', path: 'address.state' }],
      [field('af-1', 'State', 'select', ['Minnesota', 'Michigan', 'Mississippi'])],
    );
    expect(results).toEqual([
      { id: 'af-1', outcome: 'fill', value: { kind: 'option', option: 'Michigan' }, path: 'address.state' },
    ]);
  });

  it('gives an option-less state combobox the other spelling as an alternative', () => {
    const results = run(
      [{ id: 'af-1', action: 'fill', path: 'address.state' }],
      [field('af-1', 'State', 'combobox', [])],
    );
    expect(results).toEqual([
      { id: 'af-1', outcome: 'fill', value: { kind: 'text', text: 'MI', alternatives: ['Michigan'] }, path: 'address.state' },
    ]);
  });

  it('gives a plain state text box the stored value only', () => {
    const results = run([{ id: 'af-1', action: 'fill', path: 'address.state' }], [field('af-1', 'State')]);
    expect(results).toEqual([{ id: 'af-1', outcome: 'fill', value: { kind: 'text', text: 'MI' }, path: 'address.state' }]);
  });

  it('resolves fill on a boolean path against Yes and No options', () => {
    const results = run(
      [{ id: 'af-1', action: 'fill', path: 'workAuth.needsSponsorshipNow' }],
      [field('af-1', 'Need sponsorship?', 'radio', ['Yes', 'No'])],
    );
    expect(results).toEqual([
      { id: 'af-1', outcome: 'fill', value: { kind: 'option', option: 'No' }, path: 'workAuth.needsSponsorshipNow' },
    ]);
  });

  it.each([
    ['Woman', 'eeo.gender', ['Man', 'Non-binary', 'Prefer not to say']],
    ['Georgia', 'address.country', ['Georgia (country)', 'South Georgia']],
  ])('checks fill of %s when no single option matches by whole word', (value, path, options) => {
    const [group, key] = path.split('.') as ['eeo' | 'address', string];
    const p = { ...profile, [group]: { ...profile[group], [key]: value } };
    const results = run([{ id: 'af-1', action: 'fill', path }], [field('af-1', 'F', 'select', options)], p);
    expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: "Profile value isn't one of the options" }]);
  });

  it('resolves fill to a single option that contains the value as a whole word', () => {
    const results = run(
      [{ id: 'af-1', action: 'fill', path: 'address.country' }],
      [field('af-1', 'Country', 'select', ['Canada', 'United States of America'])],
    );
    expect(results[0]).toMatchObject({ outcome: 'fill', value: { kind: 'option', option: 'United States of America' } });
  });

  it('flags a choose of Man for a Woman profile for review', () => {
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'Man', path: 'eeo.gender' }],
      [field('af-1', 'Gender', 'select', ['Man', 'Woman'])],
      { ...profile, eeo: { ...profile.eeo, gender: 'Woman' } },
    );
    expect(results[0]).toMatchObject({ outcome: 'fill', review: 'Model chose "Man"' });
  });

  it('drops unknown ids', () => {
    const results = run(
      [
        { id: 'af-1', action: 'fill', path: 'address.city' },
        { id: 'af-99', action: 'fill', path: 'address.city' },
      ],
      [field('af-1', 'City')],
    );
    expect(results.map((r) => r.id)).toEqual(['af-1']);
  });

  it('turns an option that is not on the form into a check', () => {
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'Martian', path: 'address.country' }],
      [field('af-1', 'Country', 'select', ['United States', 'Canada'])],
    );
    expect(results).toEqual([
      { id: 'af-1', outcome: 'check', reason: "Model picked an option that isn't on the form" },
    ]);
  });

  it('matches options case-insensitively', () => {
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'united states', path: 'address.country' }],
      [field('af-1', 'Country', 'select', ['United States', 'Canada'])],
    );
    expect(results[0]).toMatchObject({ outcome: 'fill', value: { kind: 'option', option: 'United States' } });
    expect(results[0]).not.toHaveProperty('review');
  });

  it('turns a path that resolves to null into a check', () => {
    const results = run([{ id: 'af-1', action: 'fill', path: 'links.github' }], [field('af-1', 'GitHub')]);
    expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: 'No profile data' }]);
  });

  it('checks a boolean path when the model reads the question the other way round', () => {
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'Yes', path: 'workAuth.needsSponsorshipNow' }],
      [field('af-1', 'Can you work in the US without sponsorship?', 'radio', ['Yes', 'No'])],
    );
    expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: 'Question may be worded the other way round' }]);
  });

  it('fills a boolean path without review when the model agrees with the profile', () => {
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'No', path: 'workAuth.needsSponsorshipNow' }],
      [field('af-1', 'Need sponsorship?', 'radio', ['Yes', 'No'])],
    );
    expect(results).toEqual([
      { id: 'af-1', outcome: 'fill', value: { kind: 'option', option: 'No' }, path: 'workAuth.needsSponsorshipNow' },
    ]);
  });

  it('checks a reversed reading on an option-less combobox too', () => {
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'Yes', path: 'workAuth.needsSponsorshipNow' }],
      [field('af-1', 'Can you work without sponsorship?', 'combobox')],
    );
    expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: 'Question may be worded the other way round' }]);
  });

  it('checks a Yes or No answer justified by a non-boolean path', () => {
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'No', path: 'address.country' }],
      [field('af-1', 'Are you a Singapore citizen?', 'radio', ['Yes', 'No'])],
    );
    expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: 'Answer this one yourself' }]);
  });

  it('fills a Yes or No pick when the text profile value at the path says the same', () => {
    const p = { ...profile, eeo: { ...profile.eeo, hispanicLatino: 'No' } };
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'No', path: 'eeo.hispanicLatino' }],
      [field('af-1', 'Hispanic or Latino?', 'combobox', ['Select One', 'Yes', 'No'])],
      p,
    );
    expect(results).toEqual([
      { id: 'af-1', outcome: 'fill', value: { kind: 'option', option: 'No' }, path: 'eeo.hispanicLatino' },
    ]);
  });

  it('checks a Yes or No pick that disagrees with the text profile value', () => {
    const p = { ...profile, eeo: { ...profile.eeo, hispanicLatino: 'Yes' } };
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'No', path: 'eeo.hispanicLatino' }],
      [field('af-1', 'Hispanic or Latino?', 'combobox', ['Select One', 'Yes', 'No'])],
      p,
    );
    expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: 'Question may be worded the other way round' }]);
  });

  it('checks a Yes pick on a path whose value is not Yes or No', () => {
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'Yes', path: 'address.city' }],
      [field('af-1', 'Do you live in Detroit?', 'radio', ['Yes', 'No'])],
    );
    expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: 'Answer this one yourself' }]);
  });

  it('fills a veteran Yes or No pick when the profile value starts with the same word', () => {
    const p = { ...profile, eeo: { ...profile.eeo, veteran: 'No' } };
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'No', path: 'eeo.veteran' }],
      [field('af-1', 'Are you a protected veteran?', 'radio', ['Yes', 'No'])],
      p,
    );
    expect(results).toEqual([
      { id: 'af-1', outcome: 'fill', value: { kind: 'option', option: 'No' }, path: 'eeo.veteran' },
    ]);
  });

  it('checks a Yes or No answer with a non-boolean path on an option-less select', () => {
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'No', path: 'address.country' }],
      [field('af-1', 'Are you a Singapore citizen?', 'select')],
    );
    expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: 'Answer this one yourself' }]);
  });

  it('treats choose on an option-less combobox as fill', () => {
    const p = { ...profile, eeo: { ...profile.eeo, gender: 'Woman' } };
    const results = run(
      [
        { id: 'af-1', action: 'choose', option: 'Female', path: 'eeo.gender' },
        { id: 'af-2', action: 'choose', option: 'No', path: 'workAuth.needsSponsorshipNow' },
      ],
      [field('af-1', 'Gender', 'combobox'), field('af-2', 'Need sponsorship?', 'combobox')],
      p,
    );
    expect(results).toEqual([
      { id: 'af-1', outcome: 'fill', value: { kind: 'text', text: 'Woman' }, path: 'eeo.gender' },
      { id: 'af-2', outcome: 'fill', value: { kind: 'text', text: 'No' }, path: 'workAuth.needsSponsorshipNow' },
    ]);
  });

  it.each(['work.0.company', 'education.0.school', 'skills.0', 'work'])('rejects the unadvertised path %s', (path) => {
    const p: Profile = {
      ...profile,
      work: [{ company: 'Acme', title: 'Dev', location: '', start: '2020-01', end: null, description: '' }],
      education: [{ school: 'MIT', degree: 'BS', field: 'CS', start: '2015-09', end: '2019-06', gpa: '' }],
    };
    const results = run([{ id: 'af-1', action: 'fill', path }], [field('af-1', 'Current company')], p);
    expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: 'No profile data' }]);
    const chosen = run([{ id: 'af-1', action: 'choose', option: 'Acme', path }], [field('af-1', 'Company', 'select', ['Acme'])], p);
    expect(chosen).toEqual([{ id: 'af-1', outcome: 'check', reason: 'No profile data' }]);
  });

  it('fills the current company from the one current job', () => {
    const p: Profile = {
      ...profile,
      work: [
        { company: 'Initech', title: 'Intern', location: '', start: '2018-01', end: '2019-12', description: '' },
        { company: 'Acme', title: 'Dev', location: '', start: '2020-01', end: null, description: '' },
      ],
    };
    const results = run([{ id: 'af-1', action: 'fill', path: 'currentCompany' }], [field('af-1', 'Current company')], p);
    expect(results).toEqual([
      { id: 'af-1', outcome: 'fill', value: { kind: 'text', text: 'Acme' }, path: 'currentCompany' },
    ]);
  });

  it('maps Yes and No style options on boolean paths', () => {
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'Yes, I am', path: 'workAuth.authorizedUS' }],
      [field('af-1', 'Authorized?', 'select', ['Yes, I am', 'No, I am not'])],
    );
    expect(results[0]).toMatchObject({ outcome: 'fill', value: { kind: 'option', option: 'Yes, I am' } });
  });

  it('checks boolean paths whose options are not Yes or No', () => {
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'Maybe', path: 'workAuth.authorizedUS' }],
      [field('af-1', 'Authorized?', 'select', ['Maybe', 'Later'])],
    );
    expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: "Options don't map to Yes or No" }]);
  });

  describe('sponsorship set to future', () => {
    const future: Profile = { ...profile, workAuth: { authorizedUS: true, sponsorship: 'future' } };
    const question = field('af-1', 'Will you now require sponsorship?', 'radio', ['Yes', 'No']);

    it('answers No on the now path', () => {
      const results = run([{ id: 'af-1', action: 'choose', option: 'No', path: 'workAuth.needsSponsorshipNow' }], [question], future);
      expect(results).toMatchObject([{ outcome: 'fill', value: { kind: 'option', option: 'No' } }]);
    });

    it('answers Yes on the ever path', () => {
      const results = run([{ id: 'af-1', action: 'choose', option: 'Yes', path: 'workAuth.needsSponsorshipEver' }], [question], future);
      expect(results).toMatchObject([{ outcome: 'fill', value: { kind: 'option', option: 'Yes' } }]);
    });

    it('types Yes into an option-less combobox on the ever path', () => {
      const results = run(
        [{ id: 'af-1', action: 'fill', path: 'workAuth.needsSponsorshipEver' }],
        [field('af-1', 'Will you require sponsorship in the future?', 'combobox')],
        future,
      );
      expect(results).toMatchObject([{ outcome: 'fill', value: { kind: 'text', text: 'Yes' } }]);
    });

    it('checks a reversed reading on the ever path', () => {
      const results = run([{ id: 'af-1', action: 'choose', option: 'No', path: 'workAuth.needsSponsorshipEver' }], [question], future);
      expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: 'Question may be worded the other way round' }]);
    });
  });

  it('mapping offers jobSource', () => {
    const messages = buildMappingPrompt([field('af-1', 'City')], profile);
    expect(messages[1]!.content.split('Profile:')[0]!.split('\n')).toContain('jobSource');
    expect(messages[0]!.content).toContain('Use jobSource for how-did-you-hear questions.');
  });

  it('offers both virtual sponsorship paths and not the raw enum', () => {
    const user = buildMappingPrompt([field('af-1', 'City')], profile)[1]!.content;
    const paths = user.split('Profile:')[0]!.split('\n');
    expect(paths).toContain('workAuth.needsSponsorshipNow');
    expect(paths).toContain('workAuth.needsSponsorshipEver');
    expect(paths).not.toContain('workAuth.sponsorship');
  });

  it('checks boolean paths that are unset', () => {
    const unset: Profile = { ...profile, workAuth: { authorizedUS: null, sponsorship: null } };
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'Yes', path: 'workAuth.authorizedUS' }],
      [field('af-1', 'Authorized?', 'radio', ['Yes', 'No'])],
      unset,
    );
    expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: 'No profile data' }]);
  });

  it('fills a mismatched option and flags it for review', () => {
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'Decline to self identify', path: 'eeo.gender' }],
      [field('af-1', 'Gender', 'select', ['Male', 'Female', 'Decline to self identify'])],
    );
    expect(results).toEqual([
      {
        id: 'af-1',
        outcome: 'fill',
        value: { kind: 'option', option: 'Decline to self identify' },
        path: 'eeo.gender',
        review: 'Model chose "Decline to self identify"',
      },
    ]);
  });

  it('fills an option that contains the profile value without review', () => {
    const results = run(
      [{ id: 'af-1', action: 'choose', option: 'I prefer not to say', path: 'eeo.gender' }],
      [field('af-1', 'Gender', 'select', ['Male', 'I prefer not to say'])],
      { ...profile, eeo: { ...profile.eeo, gender: 'prefer not to say' } },
    );
    expect(results[0]).not.toHaveProperty('review');
  });

  it('drops a multi-choose skill that is not in the profile', () => {
    const results = run(
      [{ id: 'af-1', action: 'choose', options: ['Python', 'Rust', 'typescript'], path: 'skills' }],
      [field('af-1', 'Skills', 'checkboxGroup', ['Python', 'Rust', 'TypeScript'])],
    );
    expect(results).toEqual([
      { id: 'af-1', outcome: 'fill', value: { kind: 'options', options: ['Python', 'TypeScript'] }, path: 'skills' },
    ]);
  });

  it('checks a multi-choose with nothing left', () => {
    const results = run(
      [{ id: 'af-1', action: 'choose', options: ['Rust'], path: 'skills' }],
      [field('af-1', 'Skills', 'checkboxGroup', ['Python', 'Rust'])],
    );
    expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: 'No profile data' }]);
  });

  it('gives a single checkbox with a boolean path a check value', () => {
    const results = run(
      [{ id: 'af-1', action: 'fill', path: 'workAuth.authorizedUS' }],
      [field('af-1', 'I am authorized', 'checkbox')],
    );
    expect(results).toEqual([
      { id: 'af-1', outcome: 'fill', value: { kind: 'check', checked: true }, path: 'workAuth.authorizedUS' },
    ]);
  });

  it('leaves a single checkbox unticked when the profile says No', () => {
    const results = run(
      [{ id: 'af-1', action: 'fill', path: 'workAuth.needsSponsorshipNow' }],
      [field('af-1', 'I will need sponsorship', 'checkbox')],
    );
    expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: 'Profile says No, left unticked' }]);
  });

  it('checks a single checkbox with a non-boolean path', () => {
    const results = run(
      [{ id: 'af-1', action: 'fill', path: 'address.city' }],
      [field('af-1', 'I agree', 'checkbox')],
    );
    expect(results).toEqual([{ id: 'af-1', outcome: 'check', reason: 'No profile data' }]);
  });

  it('accepts question on text and textarea only', () => {
    const results = run(
      [
        { id: 'af-1', action: 'question' },
        { id: 'af-2', action: 'question' },
        { id: 'af-3', action: 'question' },
      ],
      [field('af-1', 'Why us?', 'textarea'), field('af-2', 'Why?', 'text'), field('af-3', 'Pick', 'select', ['A'])],
    );
    expect(results).toEqual([
      { id: 'af-1', outcome: 'question' },
      { id: 'af-2', outcome: 'question' },
      { id: 'af-3', outcome: 'check', reason: 'Not mapped' },
    ]);
  });

  it('turns skip into a check with the model reason', () => {
    const results = run(
      [
        { id: 'af-1', action: 'skip', reason: 'No veteran status in profile' },
        { id: 'af-2', action: 'skip' },
      ],
      [field('af-1', 'Veteran'), field('af-2', 'Other')],
    );
    expect(results).toEqual([
      { id: 'af-1', outcome: 'check', reason: 'No veteran status in profile' },
      { id: 'af-2', outcome: 'check', reason: 'No profile data' },
    ]);
  });

  it('marks fields missing from the output as Not mapped', () => {
    const results = run([{ id: 'af-1', action: 'fill', path: 'address.city' }], [field('af-1', 'City'), field('af-2', 'Zip')]);
    expect(results[1]).toEqual({ id: 'af-2', outcome: 'check', reason: 'Not mapped' });
  });

  it.each(['oops', {}, null, { fields: 'x' }])('checks every field for malformed input %j', (raw) => {
    const results = validateMapping(raw, [field('af-1', 'City'), field('af-2', 'Zip')], profile);
    expect(results).toEqual([
      { id: 'af-1', outcome: 'check', reason: 'Model reply could not be read' },
      { id: 'af-2', outcome: 'check', reason: 'Model reply could not be read' },
    ]);
  });
});

describe('buildMappingPrompt', () => {
  it('includes every field id and label, and the path index', () => {
    const messages = buildMappingPrompt(
      [field('af-1', 'City'), field('af-2', 'Gender', 'select', ['Male', 'Female'])],
      profile,
    );
    const text = messages.map((m) => m.content).join('\n');
    for (const needle of ['af-1', 'City', 'af-2', 'Gender', 'Male', 'address.city', 'fullName', 'skills', 'eeo.gender']) {
      expect(text).toContain(needle);
    }
  });

  it('sends each field in the compact shape, with section and options only when present', () => {
    const fields = [
      field('af-1', 'City'),
      { ...field('af-2', 'Gender', 'select', ['Male', 'Female']), required: true, section: 'Voluntary Self-Identification' },
    ];
    const user = buildMappingPrompt(fields, profile)[1]?.content ?? '';
    const sent = JSON.parse(user.split('Fields:\n')[1] ?? '');
    expect(sent).toEqual([
      { id: 'af-1', label: 'City', kind: 'text' },
      {
        id: 'af-2',
        label: 'Gender',
        kind: 'select',
        section: 'Voluntary Self-Identification',
        options: ['Male', 'Female'],
        required: true,
      },
    ]);
  });

  it('keeps work and education out of the path index', () => {
    const withHistory: Profile = {
      ...profile,
      work: [{ company: 'Acme', title: 'Dev', location: '', start: '2020-01', end: null, description: '' }],
      education: [{ school: 'MIT', degree: 'BS', field: 'CS', start: '2015-09', end: '2019-06', gpa: '' }],
    };
    const user = buildMappingPrompt([field('af-1', 'City')], withHistory)[1]?.content ?? '';
    const index = user.split('\n\n')[0]?.split('\n') ?? [];
    expect(index).toContain('address.city');
    expect(index.filter((l) => /^(work|education)\b/.test(l))).toEqual([]);
    expect(index).toEqual(expect.arrayContaining(['currentCompany', 'currentTitle']));
  });

  it('lists current job paths only when exactly one job is current', () => {
    const job = { company: 'Acme', title: 'Dev', location: '', start: '2020-01', end: null, description: '' };
    const indexFor = (work: Profile['work']) =>
      (buildMappingPrompt([field('af-1', 'City')], { ...profile, work })[1]?.content ?? '').split('\n\n')[0]?.split('\n') ?? [];
    expect(indexFor([])).not.toContain('currentCompany');
    expect(indexFor([job, { ...job, company: 'Globex' }])).not.toContain('currentTitle');
  });
});

describe('mapWithLlm', () => {
  beforeEach(() => {
    vi.mocked(chatJson).mockReset();
    fakeBrowser.reset();
  });

  it('mapping gets only manual notes', async () => {
    const note = (id: string, text: string, source: 'manual' | 'style') => ({ id, text, source, at: 1 });
    await fakeBrowser.storage.local.set({
      memory: { notes: [note('1', 'Manual fact', 'manual'), note('2', 'Style fact', 'style')], answers: [] },
    });
    vi.mocked(chatJson).mockResolvedValueOnce({ fields: [] });
    const settings = { baseUrl: 'http://x', apiKey: '', model: 'm', effort: { autofill: null, answers: null, tailoring: null }, instructions: { answers: '', coverLetters: '', tailoring: '' } };
    await mapWithLlm(settings, [field('af-1', 'City')], profile);
    const sent = vi.mocked(chatJson).mock.calls[0]?.[2] ?? [];
    expect(sent[0]?.content).toContain('- Manual fact');
    expect(sent[0]?.content).not.toContain('Style fact');
  });

  it('sends the prompt to the autofill group and validates the reply', async () => {
    vi.mocked(chatJson).mockResolvedValueOnce({ fields: [{ id: 'af-1', action: 'fill', path: 'address.city' }] });
    const settings = { baseUrl: 'http://x', apiKey: '', model: 'm', effort: { autofill: null, answers: null, tailoring: null }, instructions: { answers: '', coverLetters: '', tailoring: '' } };
    const fields = [field('af-1', 'City')];
    const results = await mapWithLlm(settings, fields, profile);
    expect(chatJson).toHaveBeenCalledWith(settings, 'autofill', buildMappingPrompt(fields, profile));
    expect(results).toEqual([
      { id: 'af-1', outcome: 'fill', value: { kind: 'text', text: 'Detroit' }, path: 'address.city' },
    ]);
  });
});
