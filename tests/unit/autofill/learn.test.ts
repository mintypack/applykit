import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyMapping, prepareFrame } from '../../../src/lib/autofill/frame';
import { armLearning, disarmLearning } from '../../../src/lib/autofill/learn';
import { scanFields } from '../../../src/lib/autofill/scan';
import { EMPTY_PROFILE } from '../../../src/lib/storage/profile';
import type { Profile, ScannedField } from '../../../src/lib/types';

const scanOptions = { checkGeometry: false };
const profile: Profile = { ...EMPTY_PROFILE, firstName: 'Ada', lastName: 'Lovelace' };

function trusted<E extends Event>(event: E): E {
  Object.defineProperty(event, 'isTrusted', { value: true });
  return event;
}

function el<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`missing ${selector}`);
  return found;
}

// Types a value the way a person would: input events while typing, then focus leaves the field
function typeInto(input: HTMLInputElement, value: string, isTrusted = true): void {
  input.value = value;
  const inputEvent = new Event('input', { bubbles: true });
  const focusout = new FocusEvent('focusout', { bubbles: true });
  input.dispatchEvent(isTrusted ? trusted(inputEvent) : inputEvent);
  input.dispatchEvent(isTrusted ? trusted(focusout) : focusout);
}

function click(target: Element): void {
  target.dispatchEvent(trusted(new MouseEvent('click', { bubbles: true })));
}

function focusout(target: Element): void {
  target.dispatchEvent(trusted(new FocusEvent('focusout', { bubbles: true })));
}

// Scans the page and arms every field on it
function armAll(onLearn: (id: string, answer: string) => void, change: (field: ScannedField) => ScannedField = (f) => f): ScannedField[] {
  const scanned = scanFields(document, scanOptions);
  const fields = scanned.fields.map(change);
  armLearning(
    fields.map((field) => ({ field, els: scanned.elements.get(field.id) ?? [] })),
    onLearn,
  );
  return fields;
}

function idOf(fields: ScannedField[], label: string): string {
  const field = fields.find((f) => f.label === label);
  if (!field) throw new Error(`no field labelled ${label}`);
  return field.id;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

afterEach(() => disarmLearning());

describe('learning from a run', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <form>
        <label for="first">First Name</label><input id="first" name="first_name">
        <label for="why">Why do you want this job?</label><input id="why" name="why">
        <label for="team">Which team are you joining?</label><input id="team" name="team">
      </form>`;
  });

  async function run(onLearn: (id: string, answer: string) => void) {
    const { pending } = await prepareFrame({ profile, resumeId: null, getResume: async () => null, scanOptions });
    const why = idOf(pending, 'Why do you want this job?');
    const team = idOf(pending, 'Which team are you joining?');
    await applyMapping(
      [
        { id: why, outcome: 'fill', value: { kind: 'text', text: 'I like it' }, path: 'llm' },
        { id: team, outcome: 'check', reason: 'Not sure' },
      ],
      onLearn,
    );
    return { why, team };
  }

  it('ignores untrusted changes', async () => {
    const onLearn = vi.fn();
    await run(onLearn);
    typeInto(el('#why'), 'Because of the team', false);
    expect(onLearn).not.toHaveBeenCalled();
  });

  it('ignores rule-filled fields', async () => {
    const onLearn = vi.fn();
    await run(onLearn);
    expect(el<HTMLInputElement>('#first').value).toBe('Ada');
    typeInto(el('#first'), 'Augusta');
    expect(onLearn).not.toHaveBeenCalled();
  });

  it('learns a trusted correction of a model fill', async () => {
    const onLearn = vi.fn();
    const { why } = await run(onLearn);
    expect(el<HTMLInputElement>('#why').value).toBe('I like it');
    typeInto(el('#why'), '  Because of the team  ');
    expect(onLearn).toHaveBeenCalledExactlyOnceWith(why, 'Because of the team');
  });

  it('learns a field left to check', async () => {
    const onLearn = vi.fn();
    const { team } = await run(onLearn);
    typeInto(el('#team'), 'Platform');
    expect(onLearn).toHaveBeenCalledExactlyOnceWith(team, 'Platform');
  });

  it('does not learn a value equal to the fill, and stops at the next prepare', async () => {
    const onLearn = vi.fn();
    await run(onLearn);
    typeInto(el('#why'), 'I like it');
    await prepareFrame({ profile, resumeId: null, getResume: async () => null, scanOptions });
    typeInto(el('#why'), 'Something else');
    expect(onLearn).not.toHaveBeenCalled();
  });
});

describe('fields that are never scanned', () => {
  it('password field is not scanned', () => {
    document.body.innerHTML = `
      <label for="p">Choose a secret phrase</label><input id="p" type="password">
      <label for="n">New login phrase</label><input id="n" autocomplete="new-password">
      <label for="c">Name on the card</label><input id="c" autocomplete="cc-name">
      <label for="ok">Favourite colour</label><input id="ok">`;
    expect(scanFields(document, scanOptions).fields.map((f) => f.label)).toEqual(['Favourite colour']);
  });

  it('one-time-code field is not scanned', () => {
    document.body.innerHTML = `
      <label for="o">The code we sent</label><input id="o" autocomplete="one-time-code">
      <label for="cur">Your login phrase</label><input id="cur" autocomplete="username current-password">`;
    expect(scanFields(document, scanOptions).fields).toEqual([]);
  });
});

describe('what is never learned', () => {
  it('never learns a field labelled SSN or date of birth', () => {
    document.body.innerHTML = `
      <label for="ssn">Your SSN please</label><input id="ssn">
      <label for="dob">Your date of birth</label><input id="dob">`;
    const onLearn = vi.fn();
    armAll(onLearn);
    typeInto(el('#ssn'), 'abc');
    typeInto(el('#dob'), 'March first');
    expect(onLearn).not.toHaveBeenCalled();
  });

  it('never learns a value of 4 or more digits', () => {
    document.body.innerHTML = `<label for="emp">Employee ID at your last job</label><input id="emp">`;
    const onLearn = vi.fn();
    const fields = armAll(onLearn);
    typeInto(el('#emp'), '88231');
    expect(onLearn).not.toHaveBeenCalled();
    typeInto(el('#emp'), 'E-12');
    expect(onLearn).toHaveBeenCalledExactlyOnceWith(idOf(fields, 'Employee ID at your last job'), 'E-12');
  });

  it('never learns an email, tel, date or number field', () => {
    document.body.innerHTML = `
      <label for="e">Work contact address</label><input id="e" type="email">
      <label for="t">Best number to reach</label><input id="t" type="tel">
      <label for="d">Earliest start day</label><input id="d" type="date">
      <label for="n">Years of experience</label><input id="n" type="number">`;
    const onLearn = vi.fn();
    armAll(onLearn);
    typeInto(el('#e'), 'me@example.com');
    typeInto(el('#t'), '555 0100');
    typeInto(el('#d'), '2027-01-04');
    typeInto(el('#n'), '7');
    expect(onLearn).not.toHaveBeenCalled();
  });

  it('checkbox is not learned', () => {
    document.body.innerHTML = `<label><input id="cb" type="checkbox" name="relocate"> Willing to relocate?</label>`;
    const onLearn = vi.fn();
    armAll(onLearn);
    const box = el<HTMLInputElement>('#cb');
    box.checked = true;
    box.dispatchEvent(trusted(new Event('change', { bubbles: true })));
    focusout(box);
    expect(onLearn).not.toHaveBeenCalled();
  });

  it('a Workday row field is not learned', () => {
    document.body.innerHTML = `<label for="r">Role description at this job</label><input id="r">`;
    const onLearn = vi.fn();
    armAll(onLearn, (field) => ({ ...field, id: 'row-1' }));
    typeInto(el('#r'), 'Built things');
    expect(onLearn).not.toHaveBeenCalled();
  });
});

describe('learned value by kind', () => {
  it('select learns the option text, not the value attribute', () => {
    document.body.innerHTML = `
      <label for="s">Preferred team size</label>
      <select id="s"><option value="">Select one</option><option value="sz_1">Small team</option><option value="sz_2">Large team</option></select>`;
    const onLearn = vi.fn();
    const fields = armAll(onLearn);
    const select = el<HTMLSelectElement>('#s');
    select.value = 'sz_2';
    select.dispatchEvent(trusted(new Event('change', { bubbles: true })));
    expect(onLearn).toHaveBeenCalledExactlyOnceWith(idOf(fields, 'Preferred team size'), 'Large team');
  });

  it('radio learns the label of the checked member', () => {
    document.body.innerHTML = `
      <fieldset><legend>Preferred shift pattern</legend>
        <label><input type="radio" name="shift" value="d1"> Days</label>
        <label><input type="radio" name="shift" value="n1"> Nights</label>
      </fieldset>`;
    const onLearn = vi.fn();
    const fields = armAll(onLearn);
    const nights = el<HTMLInputElement>('input[value="n1"]');
    nights.checked = true;
    nights.dispatchEvent(trusted(new Event('change', { bubbles: true })));
    expect(onLearn).toHaveBeenCalledExactlyOnceWith(idOf(fields, 'Preferred shift pattern'), 'Nights');
  });

  it('combobox search text is not learned', async () => {
    document.body.innerHTML = `
      <label for="lang">Language you speak at work</label>
      <input id="lang" role="combobox" aria-controls="lang-list">
      <ul id="lang-list" role="listbox"><li role="option">English</li><li role="option">Spanish</li></ul>`;
    const onLearn = vi.fn();
    armAll(onLearn);
    const input = el<HTMLInputElement>('#lang');
    input.dispatchEvent(trusted(new KeyboardEvent('keydown', { key: 'E', bubbles: true })));
    typeInto(input, 'Engl');
    await wait(150);
    expect(onLearn).not.toHaveBeenCalled();
  });

  it('a typed exact option name without a pick is not learned', async () => {
    document.body.innerHTML = `
      <label for="lang">Language you speak at work</label>
      <input id="lang" role="combobox" aria-controls="lang-list">
      <ul id="lang-list" role="listbox"><li role="option">English</li><li role="option">Spanish</li></ul>`;
    const onLearn = vi.fn();
    armAll(onLearn);
    const input = el<HTMLInputElement>('#lang');
    input.dispatchEvent(trusted(new KeyboardEvent('keydown', { key: 'E', bubbles: true })));
    typeInto(input, 'English');
    await wait(150);
    expect(onLearn).not.toHaveBeenCalled();
  });

  it('an input combobox learns the option picked in its list', async () => {
    document.body.innerHTML = `
      <label for="lang">Language you speak at work</label>
      <input id="lang" role="combobox" aria-controls="lang-list">
      <ul id="lang-list" role="listbox"><li role="option">English</li><li role="option">Spanish</li></ul>`;
    const input = el<HTMLInputElement>('#lang');
    const spanish = el('#lang-list li:nth-child(2)');
    spanish.addEventListener('click', () => (input.value = 'Spanish'));
    const onLearn = vi.fn();
    const fields = armAll(onLearn);
    typeInto(input, 'Spa');
    click(spanish);
    await wait(150);
    focusout(input);
    expect(onLearn).toHaveBeenCalledExactlyOnceWith(idOf(fields, 'Language you speak at work'), 'Spanish');
  });

  it('a combobox pick is learned after the opening focusout', async () => {
    document.body.innerHTML = `
      <label for="pick">Language you speak at work</label>
      <button id="pick" type="button" aria-haspopup="listbox" aria-controls="pick-list">Select One</button>
      <ul id="pick-list" role="listbox"><li role="option">English</li><li role="option">Spanish</li></ul>`;
    const trigger = el<HTMLButtonElement>('#pick');
    const spanish = el('#pick-list li:nth-child(2)');
    spanish.addEventListener('click', () => (trigger.textContent = 'Spanish'));
    const onLearn = vi.fn();
    const fields = armAll(onLearn);

    click(trigger);
    focusout(trigger);
    click(spanish);
    await wait(150);
    focusout(trigger);
    await wait(150);
    expect(onLearn).toHaveBeenCalledExactlyOnceWith(idOf(fields, 'Language you speak at work'), 'Spanish');
  });
  it('events from a Draft host are not the owner using a field', async () => {
    document.body.innerHTML = `
      <label for="pick">Language you speak at work</label>
      <div id="pick" role="combobox" tabindex="0" aria-controls="pick-list"><span>Select One</span><span data-applykit-draft></span></div>
      <ul id="pick-list" role="listbox"><li role="option">English</li><li role="option">Spanish</li></ul>`;
    const onLearn = vi.fn();
    armAll(onLearn);
    el('#pick span').textContent = 'Spanish';

    click(el('[data-applykit-draft]'));
    focusout(el('#pick'));
    await wait(150);
    expect(onLearn).not.toHaveBeenCalled();
  });
});
