import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { scanFields } from '../../../src/lib/autofill/scan';

function loadFixture(name: string): void {
  document.documentElement.innerHTML = readFileSync(resolve(__dirname, `../../fixtures/forms/${name}.html`), 'utf8');
}

// happy-dom does not parse declarative shadow roots, so the template content is moved into an open root here
function attachDeclarativeShadowRoots(): void {
  document.querySelectorAll('template[shadowrootmode]').forEach((template) => {
    const host = template.parentElement;
    if (!host || host.shadowRoot) return;
    const root = host.attachShadow({ mode: 'open' });
    root.append((template as HTMLTemplateElement).content.cloneNode(true));
  });
}

function labelsOf(opts?: Parameters<typeof scanFields>[1]): string[] {
  return scanFields(document, opts).fields.map((field) => field.label);
}

describe('scanFields on custom.html', () => {
  beforeEach(() => {
    loadFixture('custom');
    attachDeclarativeShadowRoots();
  });

  it('lists the expected labels in document order', () => {
    expect(labelsOf({ checkGeometry: false })).toEqual([
      'First Name',
      'Full name',
      'Email address',
      'Mobile phone',
      'City',
      'Are you legally authorized to work in the US?',
      'Will you need visa sponsorship?',
      'Country of residence',
      'How did you hear about us?',
      'LinkedIn profile URL',
      'Describe a project you are proud of',
      'Website',
      'Website',
      'Website',
      'Website',
      'Resume/CV',
      'I agree to the privacy policy',
      'Referral code',
    ]);
  });

  it('groups radios into one field with their option texts', () => {
    const { fields, elements } = scanFields(document, { checkGeometry: false });
    const radio = fields.find((field) => field.kind === 'radio');
    expect(radio?.options).toEqual(['Yes', 'No']);
    expect(radio?.required).toBe(false);
    expect(elements.get(radio?.id ?? '')).toHaveLength(2);
    expect(fields.filter((field) => field.kind === 'radio').map((field) => field.label)).toEqual([
      'Are you legally authorized to work in the US?',
      'Will you need visa sponsorship?',
    ]);
  });

  it('detects the styled combobox and reads its listbox options', () => {
    const combo = scanFields(document, { checkGeometry: false }).fields.find((field) => field.kind === 'combobox');
    expect(combo?.label).toBe('Country of residence');
    expect(combo?.options).toEqual(['United States', 'Canada', 'Mexico']);
  });

  it('reads kind, required and maxLength', () => {
    const { fields } = scanFields(document, { checkGeometry: false });
    const byLabel = (label: string) => fields.find((field) => field.label === label);
    expect(byLabel('First Name')).toMatchObject({ kind: 'text', required: true, maxLength: 50 });
    expect(byLabel('Email address')).toMatchObject({ kind: 'email', required: true, maxLength: null });
    expect(byLabel('Mobile phone')?.kind).toBe('tel');
    expect(byLabel('LinkedIn profile URL')?.kind).toBe('url');
    expect(byLabel('Describe a project you are proud of')).toMatchObject({ kind: 'textarea', maxLength: 1000 });
    expect(byLabel('How did you hear about us?')).toMatchObject({ kind: 'select', options: ['Job board', 'Friend'] });
    expect(byLabel('I agree to the privacy policy')?.kind).toBe('checkbox');
  });

  it('ignores hidden fields by computed style', () => {
    const labels = labelsOf({ checkGeometry: false });
    expect(labels).not.toContain('Fax');
    expect(labels).not.toContain('Nickname');
    expect(labels).not.toContain('Middle name');
  });

  it('scans a radio group whose inputs are transparent behind visible labels', () => {
    document.querySelector('form')?.insertAdjacentHTML(
      'beforeend',
      `<fieldset><legend>Need sponsorship?</legend>
        <input id="sp-y" type="radio" name="needs" value="y" style="opacity: 0" /><label for="sp-y">Yes</label>
        <label><input type="radio" name="needs" value="n" style="opacity: 0" /> No</label>
      </fieldset>`,
    );
    const group = scanFields(document, { checkGeometry: false }).fields.find((field) => field.label === 'Need sponsorship?');
    expect(group).toMatchObject({ kind: 'radio', options: ['Yes', 'No'] });
  });

  it('skips a transparent checkbox with no label or a hidden label', () => {
    document.querySelector('form')?.insertAdjacentHTML(
      'beforeend',
      `<div>Trap one</div><input type="checkbox" name="trap1" style="opacity: 0" />
       <label for="trap2" style="display: none">Trap two</label><input id="trap2" type="checkbox" name="trap2" style="opacity: 0" />`,
    );
    const names = scanFields(document, { checkGeometry: false }).fields.map((field) => field.label);
    expect(names).not.toContain('Trap one');
    expect(names).not.toContain('Trap two');
  });

  it('skips inputs inside a clipped ancestor', () => {
    document.querySelector('form')?.insertAdjacentHTML(
      'beforeend',
      `<div style="position: absolute; clip: rect(0px, 0px, 0px, 0px)"><label for="w1">Clipped site</label><input id="w1" /></div>
       <div style="clip-path: inset(50%)"><label for="w2">Inset site</label><input id="w2" /></div>`,
    );
    const labels = labelsOf({ checkGeometry: false });
    expect(labels).not.toContain('Clipped site');
    expect(labels).not.toContain('Inset site');
  });

  it('skips an input clipped to an equal 1px rect and keeps one clipped to a visible rect', () => {
    document.querySelector('form')?.insertAdjacentHTML(
      'beforeend',
      `<label for="c1">One pixel</label><input id="c1" style="position: absolute; clip: rect(1px, 1px, 1px, 1px)" />
       <label for="c2">Partly clipped</label><input id="c2" style="position: absolute; clip: rect(0px, 100px, 100px, 0px)" />`,
    );
    const labels = labelsOf({ checkGeometry: false });
    expect(labels).not.toContain('One pixel');
    expect(labels).toContain('Partly clipped');
  });

  it('keeps the hidden file input', () => {
    const file = scanFields(document, { checkGeometry: false }).fields.find((field) => field.kind === 'file');
    expect(file?.label).toBe('Resume/CV');
  });

  it('skips submit and plain buttons', () => {
    expect(labelsOf({ checkGeometry: false })).not.toContain('Submit Application');
    expect(labelsOf({ checkGeometry: false })).not.toContain('Attach resume');
  });

  it('finds a field inside an open shadow root', () => {
    expect(labelsOf({ checkGeometry: false })).toContain('Referral code');
  });

  it('finds a field inside a closed shadow root through shadowRootOf', () => {
    const host = document.createElement('div');
    const closed = host.attachShadow({ mode: 'closed' });
    closed.innerHTML = '<label for="secret">Closed field</label><input id="secret" type="text" />';
    document.querySelector('form')?.append(host);

    expect(labelsOf({ checkGeometry: false })).not.toContain('Closed field');
    const labels = labelsOf({ checkGeometry: false, shadowRootOf: (el) => (el === host ? closed : el.shadowRoot) });
    expect(labels).toContain('Closed field');
  });

  it('reports hasValue per kind', () => {
    const { fields } = scanFields(document, { checkGeometry: false });
    const hasValue = (label: string) => fields.find((field) => field.label === label)?.hasValue;
    expect(hasValue('City')).toBe(true);
    expect(hasValue('First Name')).toBe(false);
    expect(hasValue('How did you hear about us?')).toBe(false);
    expect(hasValue('Are you legally authorized to work in the US?')).toBe(false);
    expect(hasValue('I agree to the privacy policy')).toBe(false);
    expect(hasValue('Resume/CV')).toBe(false);
    expect(hasValue('Country of residence')).toBe(false);
  });

  it('reports hasValue for chosen select options, checked radios and typed text', () => {
    (document.querySelector('#source') as HTMLSelectElement).value = 'friend';
    (document.querySelector('input[name="authorized"][value="no"]') as HTMLInputElement).checked = true;
    (document.querySelector('#first') as HTMLInputElement).value = '  ';
    const { fields } = scanFields(document, { checkGeometry: false });
    const hasValue = (label: string) => fields.find((field) => field.label === label)?.hasValue;
    expect(hasValue('How did you hear about us?')).toBe(true);
    expect(hasValue('Are you legally authorized to work in the US?')).toBe(true);
    expect(hasValue('First Name')).toBe(false);
  });

  it('turns checkboxes that share a name into one checkboxGroup', () => {
    document.querySelector('form')?.insertAdjacentHTML(
      'beforeend',
      '<fieldset><legend>Languages</legend><label><input type="checkbox" name="lang" value="en" /> English</label><label><input type="checkbox" name="lang" value="es" /> Spanish</label></fieldset>',
    );
    const group = scanFields(document, { checkGeometry: false }).fields.find((field) => field.kind === 'checkboxGroup');
    expect(group).toMatchObject({ label: 'Languages', options: ['English', 'Spanish'], hasValue: false });
  });

  it('reports hasValue for a checkbox group with a ticked member and a ticked single checkbox', () => {
    document.querySelector('form')?.insertAdjacentHTML(
      'beforeend',
      '<fieldset><legend>Languages</legend><label><input type="checkbox" name="lang" value="en" /> English</label><label><input type="checkbox" name="lang" value="es" checked /> Spanish</label></fieldset>',
    );
    (document.querySelector('input[name="privacy"]') as HTMLInputElement).checked = true;
    const { fields } = scanFields(document, { checkGeometry: false });
    expect(fields.find((field) => field.kind === 'checkboxGroup')?.hasValue).toBe(true);
    expect(fields.find((field) => field.label === 'I agree to the privacy policy')?.hasValue).toBe(true);
  });

  it('a button trigger showing a choice has a value', () => {
    document.body.innerHTML = '<label for="state">State</label><button id="state" type="button" aria-haspopup="listbox">Michigan</button>';
    expect(scanFields(document, { checkGeometry: false }).fields[0]).toMatchObject({ label: 'State', hasValue: true, typeable: false });
  });

  it('a native select showing a real choice that starts like a placeholder has a value', () => {
    document.body.innerHTML =
      '<label for="g">Gender</label><select id="g"><option value="">-- Choose --</option><option value="n" selected>Choose not to disclose</option></select>';
    expect(scanFields(document, { checkGeometry: false }).fields[0]).toMatchObject({ hasValue: true });
  });

  it('Select One is not a value', () => {
    document.body.innerHTML = '<label for="state">State</label><button id="state" type="button" aria-haspopup="listbox">Select One</button>';
    expect(scanFields(document, { checkGeometry: false }).fields[0]).toMatchObject({ label: 'State', hasValue: false });
  });

  it('keeps ids stable across two scans and unique across fields', () => {
    const first = scanFields(document, { checkGeometry: false }).fields.map((field) => field.id);
    const second = scanFields(document, { checkGeometry: false }).fields.map((field) => field.id);
    expect(second).toEqual(first);
    expect(new Set(first).size).toBe(first.length);
    expect(first.every((id) => /^af-\d+$/.test(id))).toBe(true);
  });
});

describe('scanFields on job board fixtures', () => {
  function labelsAndKinds(name: string): Array<[string, string]> {
    loadFixture(name);
    return scanFields(document, { checkGeometry: false }).fields.map((field) => [field.label, field.kind]);
  }

  it('reads every greenhouse field, without the country picker search box', () => {
    expect(labelsAndKinds('greenhouse')).toEqual([
      ['First Name', 'text'],
      ['Last Name', 'text'],
      ['Email', 'text'],
      ['Country', 'combobox'],
      ['Phone', 'tel'],
      ['Resume/CV', 'file'],
      ['(Optional) Personal Preferences', 'text'],
      ['Website', 'text'],
      ['Are you open to working in-person in one of our offices 25% of the time?', 'combobox'],
      ['When is the earliest you would want to start working with us?', 'text'],
      ['Do you have any deadlines or timeline considerations we should be aware of?', 'text'],
      ['AI Policy for Application', 'combobox'],
      ['Why Anthropic?', 'textarea'],
      ['Do you require visa sponsorship?', 'combobox'],
      [
        "Will you now or will you in the future require employment visa sponsorship to work in the country in which the job you're applying for is located?",
        'combobox',
      ],
      ['Additional Information', 'textarea'],
      ['LinkedIn Profile', 'text'],
      ['Are you open to relocation for this role?', 'combobox'],
      ['What is the address from which you plan on working? If you would need to relocate, please type "relocating".', 'text'],
      ['Have you ever interviewed at Anthropic before?', 'combobox'],
      ['Please read the arbitration agreement below', 'combobox'],
      ['Agreement to Arbitrate', 'combobox'],
      ['Gender', 'combobox'],
      ['Are you Hispanic/Latino?', 'combobox'],
      ['Veteran Status', 'combobox'],
    ]);
  });

  it('reads every lever field', () => {
    expect(labelsAndKinds('lever')).toEqual([
      ['Resume/CV', 'file'],
      ['Full name', 'text'],
      ['Email', 'email'],
      ['Phone', 'text'],
      ['Current location', 'text'],
      ['Current company', 'text'],
      ['LinkedIn URL', 'text'],
      ['GitHub URL', 'text'],
      ['Portfolio URL', 'text'],
      ['Language Skill(s) (Check all that apply)', 'checkboxGroup'],
      ['Preferred Name | What would you like us to call you?', 'text'],
      ['Name Pronunciation | How do you pronounce your name?', 'text'],
      ['Are you legally authorized to work in the country for which you are applying?', 'radio'],
      ['Will you now or in the future require sponsorship for employment visa status (e.g., H-1B, etc.)?', 'radio'],
      [
        'Which university are you currently attending or did you last attend? Please select "Other (School Not Listed)" if your school is not listed.',
        'select',
      ],
      ['Please tell us how you heard about this opportunity.', 'select'],
      ['What has been your favorite project or proudest accomplishment? Why?', 'textarea'],
      ['Why do you want to work at Palantir?', 'textarea'],
      [
        'As part of our interview process, we may use AI notetakers to transcribe conversations for accuracy and efficiency. Please see our candidate privacy policy for more information on how we process your data. Your decision to opt in or out of this tooling will not impact your candidacy.',
        'radio',
      ],
      ['Are you a Singapore citizen?', 'radio'],
      ['Are you a Singapore permanent resident?', 'radio'],
      ['Additional information', 'textarea'],
    ]);
  });
});
