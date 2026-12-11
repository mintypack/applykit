import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { showDraftButtons, removeDraftButtons } from '../../../src/lib/autofill/draftButtons';
import { fieldElements } from '../../../src/lib/autofill/frame';
import { send } from '../../../src/lib/messaging';
import type { QuestionItem } from '../../../src/lib/types';

vi.mock('../../../src/lib/autofill/frame', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/lib/autofill/frame')>()),
  fieldElements: vi.fn(),
}));
vi.mock('../../../src/lib/messaging', () => ({ send: vi.fn() }));

function question(id: string): QuestionItem {
  return { id, label: `Question ${id}`, maxLength: null };
}

// Points each field id at the element with that id in the document
function registerById(): void {
  vi.mocked(fieldElements).mockImplementation((id) => {
    const el = document.getElementById(id);
    return el ? [el] : [];
  });
}

function trustedClick(): MouseEvent {
  const event = new MouseEvent('click', { bubbles: true, composed: true, cancelable: true });
  Object.defineProperty(event, 'isTrusted', { value: true });
  return event;
}

function hosts(): Element[] {
  return Array.from(document.querySelectorAll('[data-applykit-draft]'));
}

describe('draft buttons', () => {
  beforeEach(() => {
    registerById();
    vi.mocked(send).mockResolvedValue({ opened: true });
  });
  afterEach(() => {
    removeDraftButtons();
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('draft button does not submit', () => {
    document.body.innerHTML = '<form><textarea id="af-1"></textarea><button type="submit">Send</button></form>';
    const form = document.querySelector('form')!;
    const submitted = vi.fn((event: Event) => event.preventDefault());
    const formClick = vi.fn();
    form.addEventListener('submit', submitted);
    form.addEventListener('click', formClick);

    const [button] = showDraftButtons([question('af-1')]);
    const host = document.getElementById('af-1')!.nextElementSibling as HTMLElement;
    expect(host.hasAttribute('data-applykit-draft')).toBe(true);
    expect(host.getAttribute('style')).toBe('all: initial !important; display: inline-block !important');
    expect(host.shadowRoot).toBeNull();
    expect(button!.type).toBe('button');
    expect(button!.textContent).toBe('Draft');

    const event = trustedClick();
    button!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(formClick).not.toHaveBeenCalled();
    expect(submitted).not.toHaveBeenCalled();
  });

  it('an untrusted click does nothing', () => {
    document.body.innerHTML = '<form><textarea id="af-1"></textarea></form>';
    const [button] = showDraftButtons([question('af-1')]);
    const event = new MouseEvent('click', { bubbles: true, composed: true, cancelable: true });
    button!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('only textareas get a button', () => {
    document.body.innerHTML = `
      <textarea id="af-1"></textarea>
      <input id="af-2" type="text">
      <select id="af-3"><option>A</option></select>
      <div id="af-4" contenteditable="true"></div>`;
    const buttons = showDraftButtons(['af-1', 'af-2', 'af-3', 'af-4', 'af-5'].map(question));
    expect(buttons).toHaveLength(1);
    expect(hosts()).toHaveLength(1);
    expect(document.getElementById('af-1')!.nextElementSibling).toBe(hosts()[0]);
  });

  it('one button per question across runs', () => {
    document.body.innerHTML = '<textarea id="af-1"></textarea><textarea id="af-2"></textarea>';
    showDraftButtons([question('af-1'), question('af-1')]);
    expect(hosts()).toHaveLength(1);
    const buttons = showDraftButtons([question('af-1'), question('af-2')]);
    expect(buttons).toHaveLength(2);
    expect(hosts()).toHaveLength(2);
    removeDraftButtons();
    expect(hosts()).toHaveLength(0);
  });

  it('a host left by an earlier content script is replaced', () => {
    document.body.innerHTML = '<textarea id="af-1"></textarea><span data-applykit-draft id="orphan"></span>';
    const buttons = showDraftButtons([question('af-1')]);
    expect(buttons).toHaveLength(1);
    expect(hosts()).toHaveLength(1);
    expect(document.getElementById('orphan')).toBeNull();
    expect(document.getElementById('af-1')!.nextElementSibling).toBe(hosts()[0]);
  });

  it('click sends draft:open with the field id', async () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<textarea id="af-1"></textarea><textarea id="af-7"></textarea>';
    const buttons = showDraftButtons([question('af-1'), question('af-7')]);
    vi.mocked(send).mockResolvedValue({ opened: false });

    buttons[1]!.dispatchEvent(trustedClick());
    expect(send).toHaveBeenCalledWith('draft:open', { id: 'af-7' });
    await vi.advanceTimersByTimeAsync(0);
    expect(buttons[1]!.textContent).toBe('Open Applykit to see the draft');
    vi.advanceTimersByTime(2999);
    expect(buttons[1]!.textContent).toBe('Open Applykit to see the draft');
    vi.advanceTimersByTime(1);
    expect(buttons[1]!.textContent).toBe('Draft');
  });
});
