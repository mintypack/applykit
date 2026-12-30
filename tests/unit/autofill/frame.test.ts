import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyMapping, isChatWidgetFrame, prepareFollowUp, prepareFrame, showField } from '../../../src/lib/autofill/frame';
import { matchSavedAnswer, savedKey } from '../../../src/lib/autofill/savedAnswers';
import { scanFields } from '../../../src/lib/autofill/scan';
import { EMPTY_PROFILE } from '../../../src/lib/storage/profile';
import type { Profile, ResumePdfWire } from '../../../src/lib/types';

const profile: Profile = {
  ...EMPTY_PROFILE,
  firstName: 'Ada',
  lastName: 'Lovelace',
  email: 'ada@example.com',
  phone: '555-0100',
  links: { linkedin: 'https://linkedin.com/in/ada', github: '', portfolio: '' },
};
const scanOptions = { checkGeometry: false };
const pdf: ResumePdfWire = { name: 'cv.pdf', type: 'application/pdf', base64: btoa('%PDF') };

function loadFixture(): void {
  document.documentElement.innerHTML = readFileSync(resolve(__dirname, '../../fixtures/forms/custom.html'), 'utf8');
  // happy-dom does not parse declarative shadow roots
  document.querySelectorAll('template[shadowrootmode]').forEach((template) => {
    const host = template.parentElement;
    if (!host || host.shadowRoot) return;
    host.attachShadow({ mode: 'open' }).append((template as HTMLTemplateElement).content.cloneNode(true));
  });
}

function input(name: string): HTMLInputElement {
  const found = document.querySelector<HTMLInputElement>(`[name="${name}"]`);
  if (!found) throw new Error(`missing ${name}`);
  return found;
}

beforeEach(loadFixture);

describe('prepareFrame', () => {
  it('skips fields that already have a value', async () => {
    const { report, pending } = await prepareFrame({ profile, resumeId: null, getResume: async () => null, scanOptions });
    expect(report.filled.map((f) => f.label)).not.toContain('City');
    expect(pending.map((f) => f.label)).not.toContain('City');
    expect(input('city').value).toBe('Austin');
  });

  it('fills rule fields and returns the rest as pending', async () => {
    const { report, pending } = await prepareFrame({ profile, resumeId: null, getResume: async () => null, scanOptions });
    expect(input('first_name').value).toBe('Ada');
    expect(input('email').value).toBe('ada@example.com');
    expect(report.filled.every((f) => f.source === 'rule')).toBe(true);
    expect(report.filled.map((f) => f.label)).toEqual(expect.arrayContaining(['First Name', 'Email address', 'Mobile phone']));
    expect(pending.map((f) => f.label)).toContain('Describe a project you are proud of');
  });

  it('reports No resume selected when no resume id is given', async () => {
    const getResume = vi.fn(async () => pdf);
    const { report } = await prepareFrame({ profile, resumeId: null, getResume, scanOptions });
    expect(report.toCheck).toContainEqual(expect.objectContaining({ label: 'Resume/CV', reason: 'No resume selected' }));
    expect(getResume).not.toHaveBeenCalled();
  });

  it('reports a chosen resume without a PDF', async () => {
    const { report } = await prepareFrame({ profile, resumeId: 'r1', getResume: async () => null, scanOptions });
    expect(report.toCheck).toContainEqual(expect.objectContaining({ reason: 'The chosen resume has no PDF' }));
  });

  it('attaches the resume when one is stored', async () => {
    const { report } = await prepareFrame({ profile, resumeId: 'r1', getResume: async () => pdf, scanOptions });
    expect(report.filled.map((f) => f.label)).toContain('Resume/CV');
    expect(input('resume').files?.[0]?.name).toBe('cv.pdf');
  });

  it('keeps filling other fields when getResume rejects', async () => {
    const { report } = await prepareFrame({
      profile,
      resumeId: 'r1',
      getResume: async () => {
        throw new Error('Storage unavailable');
      },
      scanOptions,
    });
    expect(input('first_name').value).toBe('Ada');
    expect(report.filled.map((f) => f.label)).toContain('First Name');
    expect(report.toCheck).toContainEqual(expect.objectContaining({ label: 'Resume/CV', reason: 'Storage unavailable' }));
  });

  it('does not call getResume when there is no resume field', async () => {
    document.querySelector('#resume')?.remove();
    const getResume = vi.fn(async () => pdf);
    await prepareFrame({ profile, resumeId: 'r1', getResume, scanOptions });
    expect(getResume).not.toHaveBeenCalled();
  });

  it('adds one Captcha entry for several captcha iframes', async () => {
    for (const src of ['https://www.google.com/recaptcha/api2/anchor', 'https://www.google.com/recaptcha/api2/bframe']) {
      const frame = document.createElement('iframe');
      vi.spyOn(frame, 'getAttribute').mockReturnValue(src);
      vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({ top: 10, bottom: 88, left: 0, right: 300, width: 300, height: 78 } as DOMRect);
      document.body.append(frame);
    }
    const { report } = await prepareFrame({ profile, resumeId: null, getResume: async () => null, scanOptions });
    expect(report.toCheck.filter((item) => item.label === 'Captcha')).toHaveLength(1);
  });

  it('lists captcha iframes under to check', async () => {
    // The src is faked on the instance because happy-dom logs an error when it is asked to load an iframe page
    const frame = document.createElement('iframe');
    vi.spyOn(frame, 'getAttribute').mockReturnValue('https://www.google.com/recaptcha/api2/anchor');
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({ top: 10, bottom: 88, left: 0, right: 300, width: 300, height: 78 } as DOMRect);
    document.body.append(frame);
    const { report } = await prepareFrame({ profile, resumeId: null, getResume: async () => null, scanOptions });
    expect(report.toCheck).toContainEqual({ id: '', label: 'Captcha', section: '', reason: 'Solve this one yourself' });
  });

  it('invisible recaptcha is not reported', async () => {
    const frame = document.createElement('iframe');
    vi.spyOn(frame, 'getAttribute').mockReturnValue('https://www.google.com/recaptcha/api2/anchor');
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({ width: 0, height: 0 } as DOMRect);
    document.body.append(frame);
    const { report } = await prepareFrame({ profile, resumeId: null, getResume: async () => null, scanOptions });
    expect(report.toCheck.some((item) => item.label === 'Captcha')).toBe(false);
  });

  it('a captcha frame far off-screen is not reported', async () => {
    const frame = document.createElement('iframe');
    vi.spyOn(frame, 'getAttribute').mockReturnValue('https://www.google.com/recaptcha/api2/bframe');
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({ top: -10000, bottom: -9922, left: 0, right: 300, width: 300, height: 78 } as DOMRect);
    document.body.append(frame);
    const { report } = await prepareFrame({ profile, resumeId: null, getResume: async () => null, scanOptions });
    expect(report.toCheck.some((item) => item.label === 'Captcha')).toBe(false);
  });

  it('a captcha frame inside a visibility hidden parent is not reported', async () => {
    const holder = document.createElement('div');
    holder.style.visibility = 'hidden';
    const frame = document.createElement('iframe');
    vi.spyOn(frame, 'getAttribute').mockReturnValue('https://www.google.com/recaptcha/api2/bframe');
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({ top: 10, bottom: 88, left: 0, right: 300, width: 300, height: 78 } as DOMRect);
    holder.append(frame);
    document.body.append(holder);
    const { report } = await prepareFrame({ profile, resumeId: null, getResume: async () => null, scanOptions });
    expect(report.toCheck.some((item) => item.label === 'Captcha')).toBe(false);
  });

  it('reports a captcha frame that is tall enough to solve', async () => {
    const frame = document.createElement('iframe');
    vi.spyOn(frame, 'getAttribute').mockReturnValue('https://www.google.com/recaptcha/api2/anchor');
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({ top: 10, bottom: 88, left: 0, right: 300, width: 300, height: 78 } as DOMRect);
    document.body.append(frame);
    const { report } = await prepareFrame({ profile, resumeId: null, getResume: async () => null, scanOptions });
    expect(report.toCheck.some((item) => item.label === 'Captcha')).toBe(true);
  });
});

describe('isChatWidgetFrame', () => {
  const run = () => isChatWidgetFrame(scanOptions);

  it('chat widget frame is skipped', () => {
    document.body.innerHTML = '<form><input type="text" aria-label="Message"><button>Send</button></form>';
    expect(run()).toBe(true);
  });

  it('keeps a sparse frame that has a file input', () => {
    document.body.innerHTML = '<input type="file" aria-label="Resume">';
    expect(run()).toBe(false);
  });

  it('keeps a sparse frame whose fields sit in an application form', () => {
    document.body.innerHTML = '<form aria-label="Apply for this job"><input type="text" aria-label="Email"></form>';
    expect(run()).toBe(false);
  });

  it('keeps a frame with three fields', () => {
    document.body.innerHTML = '<input aria-label="First name"><input aria-label="Last name"><input aria-label="Email">';
    expect(run()).toBe(false);
  });
});

describe('prepareFrame with lazy dropdowns', () => {
  // Generic markup written for these tests, not Workday markup: the list loads its options on click
  function lazyState(): { button: HTMLButtonElement; list: HTMLElement } {
    document.body.innerHTML = `
      <label for="state">State</label>
      <button id="state" type="button" aria-haspopup="listbox" aria-controls="state-list"></button>
      <ul id="state-list" role="listbox"></ul>`;
    const button = document.querySelector<HTMLButtonElement>('#state') as HTMLButtonElement;
    const list = document.querySelector<HTMLElement>('#state-list') as HTMLElement;
    button.addEventListener('click', () => {
      list.innerHTML = '<li role="option">Ohio</li><li role="option">Michigan</li>';
    });
    list.addEventListener('click', (event) => {
      button.textContent = (event.target as Element).textContent;
      list.innerHTML = '';
    });
    button.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') list.innerHTML = '';
    });
    return { button, list };
  }

  it('probed options reach the rules', async () => {
    const { button } = lazyState();
    const withState: Profile = { ...profile, address: { ...profile.address, state: 'MI' } };
    const { report, pending } = await prepareFrame({ profile: withState, resumeId: null, getResume: async () => null, scanOptions });
    expect(report.filled).toEqual([expect.objectContaining({ label: 'State', source: 'rule' })]);
    expect(pending).toEqual([]);
    expect(button.textContent).toBe('Michigan');
  });

  it('a list that changes when opened goes to check', async () => {
    const { button, list } = lazyState();
    button.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') button.textContent = 'Ohio';
    });
    list.addEventListener('click', () => {
      throw new Error('no option is clicked');
    });
    const withState: Profile = { ...profile, address: { ...profile.address, state: 'MI' } };
    const { report, pending } = await prepareFrame({ profile: withState, resumeId: null, getResume: async () => null, scanOptions });
    expect(report.toCheck).toEqual([expect.objectContaining({ label: 'State', reason: 'Opening this list changed it. Check the value.' })]);
    expect(report.filled).toEqual([]);
    expect(pending).toEqual([]);
    expect(button.textContent).toBe('Ohio');
  });
});

describe('saved answers in the frame pipeline', () => {
  const office = 'Which office do you prefer';

  it('saved answer fills a lazy dropdown option', async () => {
    document.body.innerHTML = `
      <label for="office">${office}</label>
      <button id="office" type="button" aria-haspopup="listbox" aria-controls="office-list"></button>
      <ul id="office-list" role="listbox"></ul>`;
    const button = document.querySelector<HTMLButtonElement>('#office') as HTMLButtonElement;
    const list = document.querySelector<HTMLElement>('#office-list') as HTMLElement;
    button.addEventListener('click', () => {
      list.innerHTML = '<li role="option">Austin</li><li role="option">Denver</li>';
    });
    button.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') list.innerHTML = '';
    });
    const { pending } = await prepareFrame({ profile, resumeId: null, getResume: async () => null, scanOptions });
    expect(pending).toHaveLength(1);
    const saved = [{ id: 'a', question: office, section: '', key: savedKey(office, ''), answer: 'denver', at: 0 }];
    const [only] = pending;
    expect(only && matchSavedAnswer(only, saved)).toEqual({ kind: 'option', option: 'Denver' });
  });

  it("a saved answer never overrides the tab's source", async () => {
    document.body.innerHTML = `
      <label for="src">How did you hear about us</label>
      <select id="src"><option value="">Select</option><option>LinkedIn</option><option>Referral</option></select>`;
    const withSource: Profile = { ...profile, jobSource: 'LinkedIn' };
    const { report, pending } = await prepareFrame({ profile: withSource, resumeId: null, getResume: async () => null, scanOptions });
    expect(report.filled).toEqual([expect.objectContaining({ label: 'How did you hear about us', source: 'rule' })]);
    expect(pending).toEqual([]);
    expect((document.querySelector('#src') as HTMLSelectElement).value).toBe('LinkedIn');
  });
});

describe('applyMapping', () => {
  async function prepared() {
    return prepareFrame({ profile, resumeId: null, getResume: async () => null, scanOptions });
  }
  function idOf(label: string): string {
    const found = scanFields(document, scanOptions).fields.find((f) => f.label === label);
    if (!found) throw new Error(`missing ${label}`);
    return found.id;
  }

  it('fills llm results and lists review notes', async () => {
    await prepared();
    const id = idOf('How did you hear about us?');
    const report = await applyMapping([
      { id, outcome: 'fill', value: { kind: 'option', option: 'Friend' }, path: 'x', review: 'Model chose "Friend"' },
    ], () => undefined);
    expect(document.querySelector<HTMLSelectElement>('#source')?.value).toBe('friend');
    const item = { id, label: 'How did you hear about us?', section: expect.any(String), kind: 'select' };
    expect(report.filled).toEqual([{ ...item, source: 'llm' }]);
    expect(report.toCheck).toEqual([{ ...item, reason: 'Model chose "Friend"' }]);
  });

  it('puts question results into questions with the max length', async () => {
    await prepared();
    const id = idOf('Describe a project you are proud of');
    const report = await applyMapping([{ id, outcome: 'question' }], () => undefined);
    expect(report.questions).toEqual([{ id, label: 'Describe a project you are proud of', maxLength: 1000 }]);
  });

  it('puts check results into to check', async () => {
    await prepared();
    const id = idOf('How did you hear about us?');
    const report = await applyMapping([{ id, outcome: 'check', reason: 'No profile data' }], () => undefined);
    expect(report.toCheck).toEqual([{ id, label: 'How did you hear about us?', section: expect.any(String), kind: 'select', reason: 'No profile data' }]);
  });

  it('ignores ids that were not scanned', async () => {
    await prepared();
    const report = await applyMapping([{ id: 'af-nope', outcome: 'check', reason: 'x' }], () => undefined);
    expect(report).toEqual({ filled: [], toCheck: [], questions: [] });
  });
});

describe('prepareFollowUp', () => {
  const input0 = { profile, resumeId: null, getResume: async () => null, scanOptions };

  function addField(html: string): void {
    const holder = document.createElement('div');
    holder.innerHTML = html;
    document.body.append(holder);
  }

  it('finds nothing when the form did not change', async () => {
    await prepareFrame(input0);
    expect(await prepareFollowUp(input0)).toEqual({ report: { filled: [], toCheck: [], questions: [] }, pending: [] });
  });

  it('fills a new field a rule answers and returns only the other new fields as pending', async () => {
    const first = await prepareFrame(input0);
    addField('<label for="late-email">Email</label><input id="late-email"><label for="late-q">Please identify your race</label><input id="late-q">');
    const followUp = await prepareFollowUp(input0);
    expect(followUp.report.filled.map((f) => f.label)).toEqual(['Email']);
    expect(followUp.pending.map((f) => f.label)).toEqual(['Please identify your race']);
    expect(first.pending.map((f) => f.id)).not.toContain(followUp.pending[0]?.id);
  });

  it('lets a later apply fill both the first fields and the new ones', async () => {
    const first = await prepareFrame(input0);
    addField('<label for="late-q">Please identify your race</label><input id="late-q">');
    const followUp = await prepareFollowUp(input0);
    const ids = [first.pending.find((f) => f.kind === 'text')?.id ?? '', followUp.pending[0]?.id ?? ''];
    const report = await applyMapping(
      ids.map((id) => ({ id, outcome: 'fill', value: { kind: 'text', text: 'v' }, path: 'firstName' })),
      vi.fn(),
    );
    expect(report.filled.map((f) => f.id)).toEqual(ids);
  });

  it('finds nothing before any prepare', async () => {
    vi.resetModules();
    const fresh = await import('../../../src/lib/autofill/frame');
    expect((await fresh.prepareFollowUp(input0)).pending).toEqual([]);
  });
});

describe('showField', () => {
  it('called twice keeps the original outline', async () => {
    vi.useFakeTimers();
    try {
      const { report } = await prepareFrame({ profile, resumeId: null, getResume: async () => null, scanOptions });
      const id = report.filled[0]?.id ?? '';
      const el = document.querySelector<HTMLElement>(`[name="first_name"]`);
      if (!el) throw new Error('missing first_name');
      el.style.outline = '1px dotted red';
      showField(id);
      showField(id);
      vi.advanceTimersByTime(5000);
      expect(el.style.outline).toBe('red dotted 1px');
    } finally {
      vi.useRealTimers();
    }
  });
});
