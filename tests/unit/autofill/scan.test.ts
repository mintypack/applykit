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
      'Country of residence',
      'How did you hear about us?',
      'LinkedIn profile URL',
      'Describe a project you are proud of',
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
    expect(fields.filter((field) => field.kind === 'radio')).toHaveLength(1);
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

  it('keeps ids stable across two scans and unique across fields', () => {
    const first = scanFields(document, { checkGeometry: false }).fields.map((field) => field.id);
    const second = scanFields(document, { checkGeometry: false }).fields.map((field) => field.id);
    expect(second).toEqual(first);
    expect(new Set(first).size).toBe(first.length);
    expect(first.every((id) => /^af-\d+$/.test(id))).toBe(true);
  });
});

describe('scanFields on job board fixtures', () => {
  it('finds the greenhouse basics and a resume file field', () => {
    loadFixture('greenhouse');
    const { fields } = scanFields(document, { checkGeometry: false });
    const labels = fields.map((field) => field.label);
    for (const label of ['First Name', 'Last Name', 'Email', 'Phone']) expect(labels).toContain(label);
    const file = fields.find((field) => field.kind === 'file');
    expect(file?.label).toMatch(/resume|cv/i);
  });

  it('finds the lever basics and a resume file field', () => {
    loadFixture('lever');
    const { fields } = scanFields(document, { checkGeometry: false });
    const labels = fields.map((field) => field.label);
    for (const label of ['Full name', 'Email', 'Phone']) expect(labels).toContain(label);
    const file = fields.find((field) => field.kind === 'file');
    expect(file?.label).toMatch(/resume|cv/i);
  });
});
