import { act, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fillElement, focusField } from '../../../src/lib/autofill/fill';
import type { FillValue } from '../../../src/lib/types';

function el<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`missing ${selector}`);
  return found;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('fillElement', () => {
  it('updates a React controlled input', async () => {
    function Controlled() {
      const [text, setText] = useState('');
      return (
        <>
          <input aria-label="name" value={text} onChange={(e) => setText(e.target.value)} />
          <output data-testid="state">{text}</output>
        </>
      );
    }
    render(<Controlled />);
    const input = screen.getByLabelText('name');
    await act(async () => {
      expect(await fillElement([input], 'text', { kind: 'text', text: 'Ada' })).toEqual({ ok: true });
    });
    expect(screen.getByTestId('state').textContent).toBe('Ada');
  });

  it('a field no longer on the page is not filled', async () => {
    const input = document.createElement('input');
    expect(await fillElement([input], 'text', { kind: 'text', text: 'Ada' })).toEqual({ ok: false, reason: 'Field not found on page' });
    expect(input.value).toBe('');
  });

  it('reports a value the field did not accept', async () => {
    document.body.innerHTML = '<input type="number" aria-label="years">';
    const input = el<HTMLInputElement>('input');
    expect(await fillElement([input], 'text', { kind: 'text', text: 'lots' })).toEqual({ ok: false, reason: 'Value was not accepted' });
  });

  it('accepts a textarea filled with CRLF line breaks', async () => {
    document.body.innerHTML = '<textarea aria-label="bio"></textarea>';
    expect(await fillElement([el('textarea')], 'textarea', { kind: 'text', text: 'a\r\nb' })).toEqual({ ok: true });
  });

  it('accepts an email with surrounding spaces', async () => {
    document.body.innerHTML = '<input type="email" aria-label="mail">';
    expect(await fillElement([el('input')], 'email', { kind: 'text', text: ' a@b.co ' })).toEqual({ ok: true });
  });

  it('selects a native option by text', async () => {
    document.body.innerHTML = '<select><option value="">Select</option><option value="b">Job board</option></select>';
    const select = el<HTMLSelectElement>('select');
    const onChange = vi.fn();
    select.addEventListener('change', onChange);
    expect(await fillElement([select], 'select', { kind: 'option', option: 'job board' })).toEqual({ ok: true });
    expect(select.value).toBe('b');
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('selects a native option from text by value', async () => {
    document.body.innerHTML = '<select><option value="b">Job board</option><option value="f">Friend</option></select>';
    const select = el<HTMLSelectElement>('select');
    expect(await fillElement([select], 'select', { kind: 'text', text: 'f' })).toEqual({ ok: true });
    expect(select.value).toBe('f');
  });

  it('rejects text that matches no native option', async () => {
    document.body.innerHTML = '<select><option value="b">Woman</option></select>';
    const result = await fillElement([el('select')], 'select', { kind: 'text', text: 'Man' });
    expect(result).toEqual({ ok: false, reason: 'Option not found in list' });
  });

  it('clicks the radio whose label matches', async () => {
    document.body.innerHTML =
      '<label><input type="radio" name="a" value="y" /> Yes</label><label><input type="radio" name="a" value="n" /> No</label>';
    const radios = Array.from(document.querySelectorAll('input'));
    expect(await fillElement(radios, 'radio', { kind: 'option', option: 'No' })).toEqual({ ok: true });
    expect(radios.map((r) => r.checked)).toEqual([false, true]);
  });

  it('ticks the chosen boxes of a group and keeps boxes the user ticked', async () => {
    document.body.innerHTML =
      '<label><input type="checkbox" name="c" checked /> Alpha</label><label><input type="checkbox" name="c" /> Beta</label>';
    const boxes = Array.from(document.querySelectorAll('input'));
    expect(await fillElement(boxes, 'checkboxGroup', { kind: 'options', options: ['Beta'] })).toEqual({ ok: true });
    expect(boxes.map((b) => b.checked)).toEqual([true, true]);
  });

  it('never unticks a single checkbox', async () => {
    document.body.innerHTML = '<input type="checkbox" checked />';
    const box = el<HTMLInputElement>('input');
    expect(await fillElement([box], 'checkbox', { kind: 'check', checked: false })).toEqual({ ok: true });
    expect(box.checked).toBe(true);
  });

  it('ticks an unticked checkbox', async () => {
    document.body.innerHTML = '<input type="checkbox" />';
    const box = el<HTMLInputElement>('input');
    expect(await fillElement([box], 'checkbox', { kind: 'check', checked: true })).toEqual({ ok: true });
    expect(box.checked).toBe(true);
  });

  it('leaves an already ticked checkbox alone', async () => {
    document.body.innerHTML = '<input type="checkbox" checked />';
    const box = el<HTMLInputElement>('input');
    const onClick = vi.fn();
    box.addEventListener('click', onClick);
    expect(await fillElement([box], 'checkbox', { kind: 'check', checked: true })).toEqual({ ok: true });
    expect(box.checked).toBe(true);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('rejects a check value on a non-checkbox field', async () => {
    document.body.innerHTML = '<input type="text" />';
    const result = await fillElement([el('input')], 'text', { kind: 'check', checked: true });
    expect(result.ok).toBe(false);
  });

  it('attaches the resume to a file input', async () => {
    document.body.innerHTML = '<input type="file" />';
    const input = el<HTMLInputElement>('input');
    const file = new File(['%PDF'], 'cv.pdf', { type: 'application/pdf' });
    expect(await fillElement([input], 'file', { kind: 'resume' }, file)).toEqual({ ok: true });
    expect(input.files?.length).toBe(1);
    expect(input.files?.[0]?.name).toBe('cv.pdf');
  });

  it('picks an option from the aria-controls listbox after a mousedown opens it', async () => {
    document.body.innerHTML = `
      <div id="cb" role="combobox" aria-controls="lb" tabindex="0">Choose</div>
      <ul id="lb" role="listbox" hidden><li role="option">Canada</li><li role="option">Mexico</li></ul>`;
    const combobox = el('#cb');
    const listbox = el('#lb');
    combobox.addEventListener('mousedown', () => listbox.removeAttribute('hidden'));
    const picked = vi.fn();
    listbox.querySelectorAll('li')[1]?.addEventListener('click', picked);
    expect(await fillElement([combobox], 'combobox', { kind: 'option', option: 'Mexico' })).toEqual({ ok: true });
    expect(picked).toHaveBeenCalledOnce();
  });

  it('types the filter text into an input combobox and clicks the new option', async () => {
    document.body.innerHTML = '<input id="cb" role="combobox" />';
    const input = el<HTMLInputElement>('#cb');
    input.addEventListener('input', () => {
      const menu = document.createElement('div');
      menu.innerHTML = '<div role="option">Austin</div>';
      document.body.append(menu);
    });
    const picked = vi.fn();
    document.body.addEventListener('click', (e) => {
      if ((e.target as Element).getAttribute('role') === 'option') picked();
    });
    expect(await fillElement([input], 'combobox', { kind: 'text', text: 'Austin' })).toEqual({ ok: true });
    expect(input.value).toBe('Austin');
    expect(picked).toHaveBeenCalledOnce();
  });

  it('picks the city in the wanted region from a list of places, and none when two tie', async () => {
    const places = (names: string[]) => {
      document.body.innerHTML = '<input id="cb" role="combobox" />';
      const input = el<HTMLInputElement>('#cb');
      input.addEventListener('input', () => {
        document.querySelectorAll('[role="option"]').forEach((option) => option.remove());
        for (const name of names) {
          const option = document.createElement('div');
          option.setAttribute('role', 'option');
          option.textContent = name;
          option.addEventListener('click', () => (input.dataset.picked = name));
          document.body.append(option);
        }
      });
      return input;
    };
    const value = { kind: 'text' as const, text: 'San Francisco', within: ['CA', 'California', 'United States'] };

    const input = places(['San Francisco Bay Area, California, United States', 'San Francisco, Cebu, Philippines', 'San Francisco, California, United States']);
    expect(await fillElement([input], 'combobox', value)).toEqual({ ok: true });
    expect(input.dataset.picked).toBe('San Francisco, California, United States');

    const tied = places(['San Francisco, Texas, United States', 'San Francisco, Ohio, United States']);
    expect(await fillElement([tied], 'combobox', value)).toEqual({ ok: false, reason: 'Option not found in list' });
    expect(tied.dataset.picked).toBeUndefined();
  });

  it('sends the focus events a widget waits for when the browser sends none', async () => {
    document.body.innerHTML = '<div id="wrap"><input id="cb" role="combobox" /></div>';
    const input = el<HTMLInputElement>('#cb');
    // A page that is not the focused window: focus() moves nothing and fires nothing
    input.focus = () => undefined;
    const seen: string[] = [];
    input.addEventListener('focus', () => seen.push('focus'));
    el('#wrap').addEventListener('focusin', () => seen.push('focusin'));
    await focusField(input);
    expect(seen).toEqual(['focus', 'focusin']);
  });

  it('sends no extra focus event when the browser sent one', async () => {
    document.body.innerHTML = '<input id="cb" role="combobox" />';
    const input = el<HTMLInputElement>('#cb');
    let count = 0;
    input.addEventListener('focus', () => count++);
    await focusField(input);
    expect(count).toBe(1);
  });

  it('focuses an input combobox before opening it', async () => {
    document.body.innerHTML = '<input id="cb" role="combobox" />';
    const input = el<HTMLInputElement>('#cb');
    const order: string[] = [];
    input.addEventListener('focus', () => order.push('focus'));
    input.addEventListener('mousedown', () => order.push('mousedown'));
    await fillElement([input], 'combobox', { kind: 'text', text: 'Nowhere' });
    expect(order.slice(0, 2)).toEqual(['focus', 'mousedown']);
  });

  it('clicks a trigger again when its list stayed shut after the first click', async () => {
    document.body.innerHTML = `
      <div id="cb" role="combobox" aria-controls="lb" aria-expanded="false" tabindex="0">Choose</div>
      <div id="lb" role="listbox"></div>`;
    const combobox = el('#cb');
    let presses = 0;
    combobox.addEventListener('mousedown', () => {
      // The widget misses the first click, as react-select does before it has recorded its focus
      if (++presses < 2) return;
      combobox.setAttribute('aria-expanded', 'true');
      el('#lb').innerHTML = '<div role="option">Mexico</div>';
    });
    const picked = vi.fn();
    el('#lb').addEventListener('click', picked);
    expect(await fillElement([combobox], 'combobox', { kind: 'option', option: 'Mexico' })).toEqual({ ok: true });
    expect(presses).toBe(2);
    expect(picked).toHaveBeenCalledOnce();
  });

  it('picks a listed option without typing, whatever spacing or dial code the list shows', async () => {
    document.body.innerHTML = `
      <input id="cb" role="combobox" aria-controls="lb" />
      <div id="lb" role="listbox"><div role="option"><span>United States</span><span>+1</span></div><div role="option">Australia +61</div></div>`;
    const input = el<HTMLInputElement>('#cb');
    const typed = vi.fn();
    input.addEventListener('input', typed);
    const picked: string[] = [];
    el('#lb').addEventListener('click', (e) => picked.push((e.target as Element).closest('[role="option"]')?.textContent ?? ''));
    expect(await fillElement([input], 'combobox', { kind: 'option', option: 'United States +1' })).toEqual({ ok: true });
    expect(picked).toEqual(['United States+1']);
    expect(typed).not.toHaveBeenCalled();
  });

  it('does not take a longer name for a shorter one', async () => {
    document.body.innerHTML = `
      <select id="s"><option value="">Select</option><option>C++</option><option>United States Minor Outlying Islands</option></select>`;
    expect(await fillElement([el('#s')], 'select', { kind: 'text', text: 'C' })).toEqual({ ok: false, reason: 'Option not found in list' });
    expect(await fillElement([el('#s')], 'select', { kind: 'text', text: 'United States' })).toEqual({ ok: false, reason: 'Option not found in list' });
  });

  it('clears the typed filter text when an input combobox finds no option', async () => {
    document.body.innerHTML = '<input id="cb" role="combobox" />';
    const input = el<HTMLInputElement>('#cb');
    const result = await fillElement([input], 'combobox', { kind: 'text', text: 'Nowhere' });
    expect(result.ok).toBe(false);
    expect(input.value).toBe('');
  });

  it('never clicks submit or plain buttons when no option matches', async () => {
    document.body.innerHTML = `
      <form id="f">
        <div id="cb" role="combobox" aria-controls="lb" tabindex="0">Choose</div>
        <ul id="lb" role="listbox"><li role="option">Canada</li></ul>
        <button id="next" type="button">Mexico</button>
        <button type="submit">Submit Application</button>
      </form>`;
    const onSubmit = vi.fn();
    const onButton = vi.fn();
    el('#f').addEventListener('submit', onSubmit);
    document.querySelectorAll('button').forEach((b) => b.addEventListener('click', onButton));
    const result = await fillElement([el('#cb')], 'combobox', { kind: 'option', option: 'Mexico' });
    expect(result).toEqual({ ok: false, reason: 'Option not found in list' });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onButton).not.toHaveBeenCalled();
  });

  it('types the first spelling, then the alternative, into an input combobox', async () => {
    document.body.innerHTML = '<input id="cb" role="combobox" />';
    const input = el<HTMLInputElement>('#cb');
    input.addEventListener('input', () => {
      document.querySelectorAll('.menu').forEach((m) => m.remove());
      if (input.value !== 'Michigan') return;
      const menu = document.createElement('div');
      menu.className = 'menu';
      menu.innerHTML = '<div role="option">Michigan</div>';
      document.body.append(menu);
    });
    const picked = vi.fn();
    document.body.addEventListener('click', (e) => {
      if ((e.target as Element).getAttribute('role') === 'option') picked();
    });
    const value: FillValue = { kind: 'text', text: 'MI', alternatives: ['Michigan'] };
    expect(await fillElement([input], 'combobox', value)).toEqual({ ok: true });
    expect(picked).toHaveBeenCalledOnce();
  });

  it('picks the alternative spelling from a button-style listbox', async () => {
    document.body.innerHTML = `
      <button id="cb" type="button" aria-haspopup="listbox" aria-controls="lb">Select</button>
      <ul id="lb" role="listbox" hidden><li role="option">Minnesota</li><li role="option">Michigan</li></ul>`;
    const button = el('#cb');
    const listbox = el('#lb');
    button.addEventListener('mousedown', () => listbox.removeAttribute('hidden'));
    const picked = vi.fn();
    listbox.querySelectorAll('li')[1]?.addEventListener('click', picked);
    const value: FillValue = { kind: 'text', text: 'MI', alternatives: ['Michigan'] };
    expect(await fillElement([button], 'combobox', value)).toEqual({ ok: true });
    expect(picked).toHaveBeenCalledOnce();
  });

  it('clicks a real choice that starts like a placeholder', async () => {
    document.body.innerHTML = `
      <div id="cb" role="combobox" aria-controls="lb" tabindex="0">Select One</div>
      <ul id="lb" role="listbox"><li role="option" aria-disabled="true">Select One</li><li role="option">Choose not to disclose</li></ul>`;
    const picked = vi.fn();
    document.querySelectorAll('li')[1]?.addEventListener('click', picked);
    const result = await fillElement([el('#cb')], 'combobox', { kind: 'option', option: 'Choose not to disclose' });
    expect(result).toEqual({ ok: true });
    expect(picked).toHaveBeenCalledOnce();
  });

  it('does not expand a text value that has no alternatives', async () => {
    document.body.innerHTML = `
      <div id="cb" role="combobox" aria-controls="lb" tabindex="0">Choose</div>
      <ul id="lb" role="listbox"><li role="option">Oregon</li></ul>`;
    const picked = vi.fn();
    document.querySelector('li')?.addEventListener('click', picked);
    const result = await fillElement([el('#cb')], 'combobox', { kind: 'text', text: 'OR' });
    expect(result).toEqual({ ok: false, reason: 'Option not found in list' });
    expect(picked).not.toHaveBeenCalled();
  });
});
