import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { FIELD_NOT_FOUND } from '../../../src/lib/autofill/notFound';
import * as messaging from '../../../src/lib/messaging';
import type { Framed, QuestionItem } from '../../../src/lib/types';
import { AnswerCards } from '../../../src/ui/AnswerCards';

const TAB_ID = 5;
const WHY: Framed<QuestionItem> = { frameId: 0, id: 'af-9', label: 'Why this role?', maxLength: 100 };
const TEAM: Framed<QuestionItem> = { frameId: 3, id: 'af-12', label: 'Tell us about your team fit', maxLength: null };
const POSTING = { url: 'https://jobs.example.com/1', title: 'Engineer', text: 'Build things', at: 1 };

function mockSend(replies: Record<string, unknown>) {
  return vi.spyOn(messaging, 'send').mockImplementation((async (type: string) => replies[type]) as typeof messaging.send);
}

function draftReply(text: string, unverified: string[] = []) {
  return { ok: true, text, unverified };
}

async function draftWhy(text = 'A short answer.') {
  fireEvent.click(screen.getAllByRole('button', { name: 'Draft' })[0]!);
  return (await screen.findByDisplayValue(text)) as HTMLTextAreaElement;
}

describe('AnswerCards', () => {
  beforeEach(() => fakeBrowser.reset());
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('cards show Draft per question', () => {
    render(<AnswerCards tabId={TAB_ID} questions={[WHY, TEAM]} posting={POSTING} />);
    expect(screen.getAllByRole('button', { name: 'Draft' })).toHaveLength(2);
    expect(screen.getByText('Why this role?')).toBeTruthy();
    expect(screen.getByText('Limit 100 characters')).toBeTruthy();
    expect(screen.queryByText('No posting captured, so drafts use only your profile and master.')).toBeNull();
  });

  it('draft:make carries the question, the limit and no note at first', async () => {
    const sendSpy = mockSend({ 'draft:make': draftReply('A short answer.') });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    await draftWhy();
    expect(sendSpy).toHaveBeenCalledWith('draft:make', { tabId: TAB_ID, question: 'Why this role?', maxLength: 100, note: null });
    expect(screen.getByText('15 / 100')).toBeTruthy();
  });

  it('Insert is disabled over the limit', async () => {
    mockSend({ 'draft:make': draftReply('A short answer.') });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    const area = await draftWhy();
    expect((screen.getByRole('button', { name: 'Insert' }) as HTMLButtonElement).disabled).toBe(false);

    fireEvent.change(area, { target: { value: 'x'.repeat(101) } });
    expect((screen.getByRole('button', { name: 'Insert' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('101 / 100').className).toContain('over');
  });

  it('Insert sends the edited text and the model draft', async () => {
    const sendSpy = mockSend({ 'draft:make': draftReply('A short answer.'), 'draft:insert': { ok: true } });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    const area = await draftWhy();
    fireEvent.change(area, { target: { value: 'My own words.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
    await waitFor(() =>
      expect(sendSpy).toHaveBeenCalledWith('draft:insert', {
        tabId: TAB_ID,
        frameId: 0,
        id: 'af-9',
        question: 'Why this role?',
        text: 'My own words.',
        draft: 'A short answer.',
      }),
    );
    expect(await screen.findByText('Inserted.')).toBeTruthy();
  });

  it('unverified numbers are listed', async () => {
    mockSend({ 'draft:make': draftReply('Grew it 40% in 12 months.', ['40%', '12']) });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    await draftWhy('Grew it 40% in 12 months.');
    expect(screen.getByText('Check: 40%, 12 are not in your profile or master.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Insert' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('field not found asks for a new autofill', async () => {
    mockSend({ 'draft:make': draftReply('A short answer.'), 'draft:insert': { ok: false, message: FIELD_NOT_FOUND } });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    await draftWhy();
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
    expect(await screen.findByText('Autofill this page again, then insert.')).toBeTruthy();
  });

  it('another insert failure shows its own message', async () => {
    mockSend({ 'draft:make': draftReply('A short answer.'), 'draft:insert': { ok: false, message: 'The field is read-only' } });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    await draftWhy();
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
    expect(await screen.findByText('The field is read-only')).toBeTruthy();
  });

  it('drafts survive leaving the tab', async () => {
    mockSend({ 'draft:make': draftReply('A short answer.') });
    const first = render(<AnswerCards tabId={TAB_ID} questions={[WHY, TEAM]} posting={POSTING} />);
    const area = await draftWhy();
    fireEvent.change(area, { target: { value: 'Edited answer.' } });
    await waitFor(async () => {
      const stored = (await browser.storage.session.get(`drafts:${TAB_ID}`))[`drafts:${TAB_ID}`] as Record<string, { text: string }>;
      expect(stored['0:af-9']?.text).toBe('Edited answer.');
    });
    first.unmount();

    render(<AnswerCards tabId={TAB_ID} questions={[WHY, TEAM]} posting={POSTING} />);
    expect(await screen.findByDisplayValue('Edited answer.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Draft' })).toHaveLength(1);
  });

  it('drafts are cleared in the panel when the stored drafts are removed', async () => {
    await browser.storage.session.set({ [`drafts:${TAB_ID}`]: { '0:af-9': { question: 'Why this role?', text: 'Kept', draft: 'Kept', unverified: [] } } });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    expect(await screen.findByDisplayValue('Kept')).toBeTruthy();
    await browser.storage.session.remove(`drafts:${TAB_ID}`);
    await waitFor(() => expect(screen.queryByDisplayValue('Kept')).toBeNull());
    expect(screen.getByRole('button', { name: 'Draft' })).toBeTruthy();
  });

  it('no posting shows the profile-only line', () => {
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={null} />);
    expect(screen.getByText('No posting captured, so drafts use only your profile and master.')).toBeTruthy();
  });

  it('error shows the hint', async () => {
    mockSend({ 'draft:make': { ok: false, message: 'Could not reach the endpoint', hint: 'Check the base URL' } });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    fireEvent.click(screen.getByRole('button', { name: 'Draft' }));
    expect(await screen.findByText('Could not reach the endpoint')).toBeTruthy();
    expect(screen.getByText('Check the base URL')).toBeTruthy();
  });

  it('a thrown send shows its message', async () => {
    vi.spyOn(messaging, 'send').mockRejectedValue(new Error('Extension context lost'));
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    fireEvent.click(screen.getByRole('button', { name: 'Draft' }));
    expect(await screen.findByText('Extension context lost')).toBeTruthy();
  });

  it('Shorter regenerates with the shorter note', async () => {
    const sendSpy = mockSend({ 'draft:make': draftReply('A short answer.') });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    await draftWhy();
    fireEvent.click(screen.getByRole('button', { name: 'Shorter' }));
    await waitFor(() =>
      expect(sendSpy).toHaveBeenLastCalledWith('draft:make', {
        tabId: TAB_ID,
        question: 'Why this role?',
        maxLength: 100,
        note: 'Make it shorter, about half as long',
      }),
    );
  });

  it('Add a note sends the note with Regenerate', async () => {
    const sendSpy = mockSend({ 'draft:make': draftReply('A short answer.') });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    await draftWhy();
    fireEvent.click(screen.getByRole('button', { name: 'Add a note' }));
    fireEvent.change(screen.getByLabelText('Note for this answer'), { target: { value: 'Mention the on-call work' } });
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
    await waitFor(() =>
      expect(sendSpy).toHaveBeenLastCalledWith('draft:make', {
        tabId: TAB_ID,
        question: 'Why this role?',
        maxLength: 100,
        note: 'Mention the on-call work',
      }),
    );
  });

  it('a note added before the first draft is sent by Draft', async () => {
    const sendSpy = mockSend({ 'draft:make': draftReply('A short answer.') });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a note' }));
    fireEvent.change(screen.getByLabelText('Note for this answer'), { target: { value: 'Lead with the migration' } });
    await draftWhy();
    expect(sendSpy).toHaveBeenCalledWith('draft:make', {
      tabId: TAB_ID,
      question: 'Why this role?',
      maxLength: 100,
      note: 'Lead with the migration',
    });
  });

  it('the note is one-off: cleared after a draft and not sent while the field is closed', async () => {
    const sendSpy = mockSend({ 'draft:make': draftReply('A short answer.') });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a note' }));
    fireEvent.change(screen.getByLabelText('Note for this answer'), { target: { value: 'Once only' } });
    await draftWhy();
    expect(screen.queryByLabelText('Note for this answer')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
    await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(2));
    expect(sendSpy).toHaveBeenLastCalledWith('draft:make', { tabId: TAB_ID, question: 'Why this role?', maxLength: 100, note: null });
  });

  it('a stored draft for a different question is ignored', async () => {
    await browser.storage.session.set({
      [`drafts:${TAB_ID}`]: { '0:af-9': { question: 'Something else?', text: 'Old', draft: 'Old', unverified: [] } },
    });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Draft' })).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByDisplayValue('Old')).toBeNull();
  });

  it('a reply that arrives after switching tabs is stored for the tab that asked', async () => {
    let finish: (reply: unknown) => void = () => undefined;
    vi.spyOn(messaging, 'send').mockImplementation(
      (() => new Promise((resolve) => (finish = resolve))) as unknown as typeof messaging.send,
    );
    await browser.storage.session.set({
      'drafts:6': { '0:af-9': { question: 'Why this role?', text: 'Tab six draft', draft: 'Tab six draft', unverified: [] } },
    });
    const view = render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    fireEvent.click(screen.getByRole('button', { name: 'Draft' }));

    view.rerender(<AnswerCards tabId={6} questions={[WHY]} posting={POSTING} />);
    expect(await screen.findByDisplayValue('Tab six draft')).toBeTruthy();
    finish(draftReply('Tab five draft'));

    await waitFor(async () => {
      const first = (await browser.storage.session.get(`drafts:${TAB_ID}`))[`drafts:${TAB_ID}`] as Record<string, { text: string }>;
      expect(first['0:af-9']?.text).toBe('Tab five draft');
    });
    expect(screen.queryByDisplayValue('Tab five draft')).toBeNull();
    expect(screen.getByDisplayValue('Tab six draft')).toBeTruthy();
    const second = (await browser.storage.session.get('drafts:6'))['drafts:6'] as Record<string, { text: string }>;
    expect(second['0:af-9']?.text).toBe('Tab six draft');
  });
  it('a request stored before mount starts that card once and is cleared', async () => {
    const sendSpy = mockSend({ 'draft:make': draftReply('Fits well.') });
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    await browser.storage.session.set({ [`draftRequest:${TAB_ID}`]: { frameId: 3, id: 'af-12' } });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY, TEAM]} posting={POSTING} />);

    expect(await screen.findByDisplayValue('Fits well.')).toBeTruthy();
    expect(scrolled.mock.contexts).toContain(document.getElementById('answer-3-af-12'));
    await waitFor(async () => expect((await browser.storage.session.get(`draftRequest:${TAB_ID}`))[`draftRequest:${TAB_ID}`]).toBeUndefined());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sendSpy.mock.calls).toEqual([['draft:make', { tabId: TAB_ID, question: TEAM.label, maxLength: null, note: null }]]);
  });

  it('a request is handled once even when its card remounts', async () => {
    const sendSpy = vi.spyOn(messaging, 'send').mockImplementation((() => new Promise(() => undefined)) as unknown as typeof messaging.send);
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    await browser.storage.session.set({ [`draftRequest:${TAB_ID}`]: { frameId: 3, id: 'af-12' } });
    const view = render(<AnswerCards tabId={TAB_ID} questions={[WHY, TEAM]} posting={POSTING} />);
    await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(1));

    view.rerender(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    view.rerender(<AnswerCards tabId={TAB_ID} questions={[WHY, TEAM]} posting={POSTING} />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  it('a request for an id with no card is cleared and drafts nothing', async () => {
    const sendSpy = mockSend({ 'draft:make': draftReply('Nope.') });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    await browser.storage.session.set({ [`draftRequest:${TAB_ID}`]: { frameId: 0, id: 'af-404' } });

    await waitFor(async () => expect((await browser.storage.session.get(`draftRequest:${TAB_ID}`))[`draftRequest:${TAB_ID}`]).toBeUndefined());
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it('a request for a card that already has a draft scrolls to it and keeps the text', async () => {
    const sendSpy = mockSend({ 'draft:make': draftReply('Replaced.') });
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    await browser.storage.session.set({ [`drafts:${TAB_ID}`]: { '0:af-9': { question: 'Why this role?', text: 'Mine', draft: 'Mine', unverified: [] } } });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    expect(await screen.findByDisplayValue('Mine')).toBeTruthy();

    await browser.storage.session.set({ [`draftRequest:${TAB_ID}`]: { frameId: 0, id: 'af-9' } });
    await waitFor(() => expect(scrolled.mock.contexts).toContain(document.getElementById('answer-0-af-9')));
    await waitFor(async () => expect((await browser.storage.session.get(`draftRequest:${TAB_ID}`))[`draftRequest:${TAB_ID}`]).toBeUndefined());
    expect(sendSpy).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('Mine')).toBeTruthy();
  });

  it("another tab's request is left alone", async () => {
    const sendSpy = mockSend({ 'draft:make': draftReply('Nope.') });
    render(<AnswerCards tabId={TAB_ID} questions={[WHY]} posting={POSTING} />);
    await browser.storage.session.set({ 'draftRequest:6': { frameId: 0, id: 'af-9' } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sendSpy).not.toHaveBeenCalled();
    expect((await browser.storage.session.get('draftRequest:6'))['draftRequest:6']).toEqual({ frameId: 0, id: 'af-9' });
  });
});
