import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { fillElement } from '../../../src/lib/autofill/fill';
import { scanFields } from '../../../src/lib/autofill/scan';

function scan() {
  return scanFields(document, { checkGeometry: false });
}

function fieldOf(label: string) {
  const result = scan();
  const field = result.fields.find((f) => f.label === label);
  if (!field) throw new Error(`no field labelled ${label}`);
  return { field, els: result.elements.get(field.id) ?? [] };
}

describe('scanFields on ashby.html', () => {
  beforeEach(() => {
    document.documentElement.innerHTML = readFileSync(resolve(__dirname, '../../fixtures/forms/ashby.html'), 'utf8');
  });

  it('labels each question by its title and leaves out the resume parser upload', () => {
    expect(scan().fields.map((f) => `${f.kind}: ${f.label}`)).toEqual([
      'text: Name',
      'file: Resume',
      'combobox: Location',
      'radio: Are you legally authorized to work in the country this role is located?',
      'radio: Are you excited to work in-office five days a week?',
      'radio: Race',
      'checkboxGroup: Are you fluent in any of these languages?',
      'checkbox: I confirm that the information I provide is true and complete.',
    ]);
  });

  it('reads Yes and No buttons as one question', () => {
    const { field } = fieldOf('Are you legally authorized to work in the country this role is located?');
    expect(field).toMatchObject({ kind: 'radio', options: ['Yes', 'No'], hasValue: false });
    expect(fieldOf('Are you excited to work in-office five days a week?').field.hasValue).toBe(true);
  });

  it('clicks the button of the wanted answer and no other', async () => {
    const { els } = fieldOf('Are you legally authorized to work in the country this role is located?');
    const clicked: string[] = [];
    els.forEach((el) => el.addEventListener('click', () => clicked.push(el.textContent ?? '')));
    expect(await fillElement(els, 'radio', { kind: 'option', option: 'No' })).toEqual({ ok: true });
    expect(clicked).toEqual(['No']);
  });

  it('leaves a pressed button alone', async () => {
    const { els } = fieldOf('Are you excited to work in-office five days a week?');
    let clicks = 0;
    els.forEach((el) => el.addEventListener('click', () => clicks++));
    expect(await fillElement(els, 'radio', { kind: 'option', option: 'Yes' })).toEqual({ ok: true });
    expect(clicks).toBe(0);
  });

  it('groups checkboxes with different names under their question', () => {
    const { field, els } = fieldOf('Are you fluent in any of these languages?');
    expect(field).toMatchObject({ kind: 'checkboxGroup', options: ['Arabic', 'French', 'I prefer not to answer'] });
    expect(els).toHaveLength(3);
  });
});
