import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { probeFields, probeOptions, shownValue } from '../../../src/lib/autofill/probe';
import { scanFields } from '../../../src/lib/autofill/scan';
import type { ScannedField } from '../../../src/lib/types';

// Generic dropdown markup written for these tests, not Workday markup

function el<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`missing ${selector}`);
  return found;
}

function scanned(selector: string): { field: ScannedField; els: Element[] } {
  const { fields, elements } = scanFields(document, { checkGeometry: false });
  const target = el(selector);
  const field = fields.find((f) => elements.get(f.id)?.[0] === target);
  if (!field) throw new Error(`not scanned ${selector}`);
  return { field, els: elements.get(field.id) ?? [] };
}

// Runs every pending timer so the probe's waits finish, then returns its result
async function settle<T>(promise: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return promise;
}

function fillList(list: Element, options: string[]): void {
  list.innerHTML = options.map((text) => `<li role="option" tabindex="-1">${text}</li>`).join('');
}

// A button whose listbox gets its options on click and loses them on Escape
function lazyButton(options: string[]): { button: HTMLButtonElement; list: HTMLElement } {
  document.body.innerHTML = `
    <label for="pick">Pick one</label>
    <button id="pick" type="button" aria-haspopup="listbox" aria-controls="pick-list"></button>
    <ul id="pick-list" role="listbox"></ul>`;
  const button = el<HTMLButtonElement>('#pick');
  const list = el<HTMLElement>('#pick-list');
  button.addEventListener('click', () => fillList(list, options));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') list.innerHTML = '';
  });
  return { button, list };
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
});

afterEach(() => {
  vi.useRealTimers();
});

describe('probeOptions', () => {
  it('reads options from aria-controls with several ids', async () => {
    document.body.innerHTML = `
      <label for="pick">Pick one</label>
      <button id="pick" type="button" aria-haspopup="listbox" aria-controls="first second"></button>
      <ul id="first" role="listbox"></ul>
      <ul id="second" role="listbox"></ul>`;
    el('#pick').addEventListener('click', () => fillList(el('#second'), ['Alpha', 'Beta']));
    const { field, els } = scanned('#pick');
    const result = await settle(probeOptions(field, els));
    expect(result).toEqual({ options: ['Alpha', 'Beta'], changed: false });
  });

  it('reads options that appear after opening', async () => {
    document.body.innerHTML = `
      <div role="option">Already here</div>
      <label for="pick">Pick one</label>
      <button id="pick" type="button" aria-haspopup="listbox"></button>`;
    el('#pick').addEventListener('click', () => {
      const menu = document.createElement('div');
      menu.setAttribute('role', 'listbox');
      fillList(menu, ['Alpha', 'Beta']);
      document.body.append(menu);
    });
    const { field, els } = scanned('#pick');
    const result = await settle(probeOptions(field, els));
    expect(result.options).toEqual(['Alpha', 'Beta']);
  });

  it('skips disabled and placeholder options', async () => {
    const { button, list } = lazyButton([]);
    button.addEventListener('click', () => {
      list.innerHTML = `
        <li role="option" aria-disabled="true">Select One</li>
        <li role="option">Choose...</li>
        <li role="option" aria-disabled="true">Gamma</li>
        <li role="option">Alpha</li>`;
    });
    const { field, els } = scanned('#pick');
    const result = await settle(probeOptions(field, els));
    expect(result.options).toEqual(['Alpha']);
  });

  it('keeps real choices that start like a placeholder', async () => {
    const { button, list } = lazyButton([]);
    button.addEventListener('click', () => {
      list.innerHTML = ['Select One', 'Select...', 'Please select', '-- Choose --', 'Choose not to disclose', 'Please do not contact me', 'Selected by recruiter']
        .map((text) => `<li role="option">${text}</li>`)
        .join('');
    });
    const { field, els } = scanned('#pick');
    const result = await settle(probeOptions(field, els));
    expect(result.options).toEqual(['Choose not to disclose', 'Please do not contact me', 'Selected by recruiter']);
  });

  it('reads the 21 choices from workday-source-open.html and not Select One', async () => {
    document.documentElement.innerHTML = readFileSync(resolve(__dirname, '../../fixtures/forms/workday-source-open.html'), 'utf8');
    const { field, els } = scanned('#source--source');
    const result = await settle(probeOptions(field, els));
    expect(result.options).toHaveLength(21);
    expect(result.options).not.toContain('Select One');
    expect(result.options[0]).toBe('Agency');
    expect(result.options.at(-1)).toBe('ZipRecruiter');
  });

  it('a list that commits only on click is unchanged after the probe', async () => {
    const { button, list } = lazyButton(['Alpha', 'Beta']);
    button.textContent = 'Select One';
    const picked = vi.fn();
    list.addEventListener('click', (event) => {
      picked();
      button.textContent = (event.target as Element).textContent;
    });
    const keys: string[] = [];
    const hovers = vi.fn();
    document.addEventListener('keydown', (event) => keys.push(event.key), true);
    for (const type of ['mouseover', 'mouseenter', 'pointerover', 'pointermove']) document.addEventListener(type, hovers, true);

    const { field, els } = scanned('#pick');
    const result = await settle(probeOptions(field, els));
    expect(result).toEqual({ options: ['Alpha', 'Beta'], changed: false });
    expect(button.textContent).toBe('Select One');
    expect(picked).not.toHaveBeenCalled();
    expect(keys).toEqual(['Escape']);
    expect(hovers).not.toHaveBeenCalled();
  });

  it('a list that commits on Escape is reported to check', async () => {
    const { button, list } = lazyButton(['Alpha', 'Beta']);
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape' && list.firstElementChild) button.textContent = list.firstElementChild.textContent;
      },
      true,
    );
    const { fields, elements } = scanFields(document, { checkGeometry: false });
    const result = await settle(probeFields(fields, elements, new Set()));
    const id = fields[0]?.id;
    expect(result.changed).toEqual([id]);
    expect(button.textContent).toBe('Alpha');
  });

  it('Escape goes to the focused element inside the list', async () => {
    const { button, list } = lazyButton(['Alpha', 'Beta']);
    let focused: Element | null = null;
    button.addEventListener('click', () => {
      focused = list.firstElementChild;
      (focused as HTMLElement).focus();
    });
    const targets: EventTarget[] = [];
    document.addEventListener('keydown', (event) => targets.push(event.target as EventTarget), true);
    const { field, els } = scanned('#pick');
    await settle(probeOptions(field, els));
    expect(focused).not.toBeNull();
    expect(targets).toEqual([focused]);
  });

  it('a typeable input gets its text back', async () => {
    document.body.innerHTML = `
      <label for="pick">Pick one</label>
      <input id="pick" role="combobox" aria-controls="pick-list" />
      <ul id="pick-list" role="listbox"></ul>`;
    const input = el<HTMLInputElement>('#pick');
    const list = el('#pick-list');
    input.addEventListener('click', () => fillList(list, ['Alpha', 'Beta']));
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      input.value = 'Alpha';
      list.innerHTML = '';
    });
    const typed = vi.fn();
    input.addEventListener('input', typed);
    const { field, els } = scanned('#pick');
    expect(field.typeable).toBe(true);
    const result = await settle(probeOptions(field, els));
    expect(result).toEqual({ options: ['Alpha', 'Beta'], changed: false });
    expect(input.value).toBe('');
    expect(typed).toHaveBeenCalled();
  });

  it('blurs the trigger when Escape leaves the list open', async () => {
    document.body.innerHTML = `
      <label for="pick">Pick one</label>
      <button id="pick" type="button" aria-haspopup="listbox" aria-controls="pick-list"></button>
      <ul id="pick-list" role="listbox"></ul>`;
    const button = el<HTMLButtonElement>('#pick');
    const list = el('#pick-list');
    button.addEventListener('click', () => fillList(list, ['Alpha']));
    const blurred = vi.spyOn(button, 'blur');
    const { field, els } = scanned('#pick');
    const result = await settle(probeOptions(field, els));
    expect(result.options).toEqual(['Alpha']);
    expect(blurred).toHaveBeenCalledOnce();
  });

  it('returns no options after the timeout', async () => {
    document.body.innerHTML = '<label for="pick">Pick one</label><button id="pick" type="button" aria-haspopup="listbox"></button>';
    const { field, els } = scanned('#pick');
    const start = Date.now();
    const result = await settle(probeOptions(field, els));
    expect(result.options).toEqual([]);
    expect(Date.now() - start).toBeGreaterThanOrEqual(1500);
  });

  it('stops early on an empty listbox', async () => {
    lazyButton([]);
    const { field, els } = scanned('#pick');
    const start = Date.now();
    const result = await settle(probeOptions(field, els));
    expect(result.options).toEqual([]);
    expect(Date.now() - start).toBeGreaterThanOrEqual(400);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});

describe('probeFields', () => {
  it('fills in the options of lazy dropdowns only', async () => {
    lazyButton(['Alpha', 'Beta']);
    const { fields, elements } = scanFields(document, { checkGeometry: false });
    const result = await settle(probeFields(fields, elements, new Set()));
    expect(result.fields[0]?.options).toEqual(['Alpha', 'Beta']);
    expect(result.changed).toEqual([]);
  });

  it('probing stops at the frame budget', async () => {
    document.body.innerHTML = [1, 2, 3, 4, 5, 6]
      .map((n) => `<label for="pick${n}">Pick ${n}</label><button id="pick${n}" type="button" aria-haspopup="listbox"></button>`)
      .join('');
    const clicks = [1, 2, 3, 4, 5, 6].map((n) => {
      const counter = vi.fn();
      el(`#pick${n}`).addEventListener('click', counter);
      return counter;
    });
    const { fields, elements } = scanFields(document, { checkGeometry: false });
    const start = Date.now();
    const result = await settle(probeFields(fields, elements, new Set()));
    expect(Date.now() - start).toBeLessThanOrEqual(6200);
    expect(clicks.at(-1)).not.toHaveBeenCalled();
    expect(clicks[0]).toHaveBeenCalledOnce();
    expect(result.fields.map((f) => f.options)).toEqual(fields.map(() => []));
  });

  it('owned fields are not probed', async () => {
    document.body.innerHTML = `
      <label for="mine">Mine</label><button id="mine" type="button" aria-haspopup="listbox" aria-controls="mine-list"></button>
      <ul id="mine-list" role="listbox"></ul>
      <label for="theirs">Theirs</label><button id="theirs" type="button" aria-haspopup="listbox" aria-controls="theirs-list"></button>
      <ul id="theirs-list" role="listbox"></ul>`;
    const ownedClick = vi.fn();
    el('#mine').addEventListener('click', ownedClick);
    el('#theirs').addEventListener('click', () => fillList(el('#theirs-list'), ['Alpha']));
    const { fields, elements } = scanFields(document, { checkGeometry: false });
    const result = await settle(probeFields(fields, elements, new Set([el('#mine')])));
    expect(ownedClick).not.toHaveBeenCalled();
    expect(result.fields.map((f) => f.options)).toEqual([[], ['Alpha']]);
  });

  it('skips fields that already have options or a value', async () => {
    document.body.innerHTML = `
      <label for="listed">Listed</label><button id="listed" type="button" aria-haspopup="listbox" aria-controls="listed-list"></button>
      <ul id="listed-list" role="listbox"><li role="option">Alpha</li></ul>
      <label for="chosen">Chosen</label><button id="chosen" type="button" aria-haspopup="listbox">Beta</button>`;
    const clicks = vi.fn();
    document.querySelectorAll('button').forEach((button) => button.addEventListener('click', clicks));
    const { fields, elements } = scanFields(document, { checkGeometry: false });
    await settle(probeFields(fields, elements, new Set()));
    expect(clicks).not.toHaveBeenCalled();
  });
});

describe('shownValue', () => {
  it("shownValue reads an input's value and a trigger's text", () => {
    document.body.innerHTML = '<input id="typed" value="Detroit" /><button id="shown" type="button">  Michigan  </button>';
    expect(shownValue(el('#typed'))).toBe('Detroit');
    expect(shownValue(el('#shown'))).toBe('Michigan');
  });
});
