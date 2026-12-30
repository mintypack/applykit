import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { resolveGroupLabel, resolveLabel } from '../../../src/lib/autofill/labels';

function pick(selector: string): Element {
  const el = document.querySelector(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
}

beforeEach(() => {
  document.documentElement.innerHTML = readFileSync(resolve(__dirname, '../../fixtures/forms/custom.html'), 'utf8');
});

describe('resolveLabel', () => {
  it('uses aria-labelledby text first', () => {
    expect(resolveLabel(pick('input[name="email"]'))).toBe('Email address');
  });

  it('prefers aria-labelledby over a label for the same input', () => {
    const input = pick('#first');
    input.setAttribute('aria-labelledby', 'email-label');
    expect(resolveLabel(input)).toBe('Email address');
  });

  it('uses label[for] and strips the asterisk', () => {
    expect(resolveLabel(pick('#first'))).toBe('First Name');
  });

  it('uses a wrapping label and strips the heavy asterisk', () => {
    expect(resolveLabel(pick('input[name="full_name"]'))).toBe('Full name');
  });

  it('uses aria-label', () => {
    expect(resolveLabel(pick('input[name="phone"]'))).toBe('Mobile phone');
  });

  it('uses the fieldset legend for radios instead of the option label', () => {
    expect(resolveLabel(pick('input[name="authorized"]'))).toBe('Are you legally authorized to work in the US?');
  });

  it('uses the placeholder', () => {
    expect(resolveLabel(pick('input[name="linkedin"]'))).toBe('LinkedIn profile URL');
  });

  it('uses the nearest preceding text block within three ancestors', () => {
    expect(resolveLabel(pick('textarea'))).toBe('Describe a project you are proud of');
  });

  it('skips generic placeholders so the preceding question text wins', () => {
    const textarea = pick('textarea');
    textarea.setAttribute('placeholder', 'Type your response');
    expect(resolveLabel(textarea)).toBe('Describe a project you are proud of');
  });

  it('ignores button text inside a wrapping label', () => {
    document.body.innerHTML =
      '<label>Resume/CV <a href="#"><span>ATTACH RESUME/CV</span><input type="file" name="resume" /></a></label>';
    expect(resolveLabel(pick('input'))).toBe('Resume/CV');
  });

  it('strips (required), trailing colons and extra whitespace', () => {
    const input = pick('#first');
    input.removeAttribute('id');
    input.setAttribute('aria-label', '  Home   address (Required) :  ');
    pick('label[for="first"]').removeAttribute('for');
    expect(resolveLabel(input)).toBe('Home address');
  });

  it('returns an empty string when nothing describes the element', () => {
    const lone = document.createElement('input');
    document.body.prepend(lone);
    expect(resolveLabel(lone)).toBe('');
  });
});

describe('labels that sit apart from their control', () => {
  it('prefers a label with a dangling for attribute over the placeholder', () => {
    document.body.innerHTML = '<div><label for="gone">Location</label><div><input placeholder="City, Country"></div></div>';
    expect(resolveLabel(document.querySelector('input')!)).toBe('Location');
  });

  it('does not borrow the label of the field before it', () => {
    document.body.innerHTML = '<div><label>First</label><input id="a"><input id="b" placeholder="Second"></div>';
    expect(resolveLabel(document.querySelector('#b')!)).toBe('Second');
  });

  it('labels a checkbox group by the text before the element holding all its boxes', () => {
    document.body.innerHTML = `
      <div><div>Pronouns</div><div><ul><div><div>
        <li><label><input type="checkbox" name="pronouns" value="He/him"><span>He/him</span></label></li>
        <li><label><input type="checkbox" name="pronouns" value="She/her"><span>She/her</span></label></li>
      </div></div></ul></div></div>`;
    expect(resolveGroupLabel(Array.from(document.querySelectorAll('input')))).toBe('Pronouns');
  });
});
