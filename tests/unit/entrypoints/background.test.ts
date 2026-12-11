import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { browser, type Browser } from 'wxt/browser';
import background from '../../../src/entrypoints/background';
import { keepAlive } from '../../../src/lib/keepAlive';
import { testConnection } from '../../../src/lib/llm/client';
import { importProfileFromTex } from '../../../src/lib/profile/importTex';
import type { AutofillReport, PrepareResult } from '../../../src/lib/types';

vi.mock('../../../src/lib/keepAlive', () => ({ keepAlive: vi.fn((work: Promise<unknown>) => work) }));
vi.mock('../../../src/lib/llm/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/lib/llm/client')>()),
  testConnection: vi.fn(),
}));
vi.mock('../../../src/lib/profile/importTex', () => ({ importProfileFromTex: vi.fn() }));

type Listener = (message: unknown, sender: unknown, sendResponse: (r: unknown) => void) => boolean | undefined;
type SendToTab = (tabId: number, message: { type: string }, options: { frameId: number }) => Promise<unknown>;

const NO_RECEIVER = 'Could not establish connection. Receiving end does not exist.';

function emptyPrepare(): PrepareResult {
  return { report: { filled: [], toCheck: [], questions: [] }, pending: [] };
}

// Starts the background with the browser APIs the fake does not implement stubbed out
function startBackground(sendToTab: SendToTab): Listener {
  Object.assign(browser.storage.local, { setAccessLevel: vi.fn(async () => undefined) });
  Object.assign(browser.sidePanel, { setPanelBehavior: vi.fn(async () => undefined) });
  Object.assign(browser.commands, { onCommand: { addListener: vi.fn() } });
  Object.assign(browser.tabs, { sendMessage: vi.fn(sendToTab) });
  const spy = vi.spyOn(browser.runtime.onMessage, 'addListener');
  background.main();
  return spy.mock.calls[0]?.[0] as unknown as Listener;
}

function setFrames(frames: { frameId: number; url: string }[]): void {
  Object.assign(browser.webNavigation, { getAllFrames: vi.fn(async () => frames) });
}

function panelSender() {
  return { id: browser.runtime.id, url: browser.runtime.getURL('/sidepanel.html') };
}

async function call(listener: Listener, message: object, sender: object = panelSender()): Promise<unknown> {
  const sendResponse = vi.fn();
  listener(message, sender, sendResponse);
  await vi.waitFor(() => expect(sendResponse).toHaveBeenCalled());
  return sendResponse.mock.calls[0]?.[0];
}

async function storedReport(tabId: number): Promise<unknown> {
  return (await browser.storage.session.get(`report:${tabId}`))[`report:${tabId}`];
}

describe('background', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
    vi.mocked(keepAlive).mockClear();
  });

  it('model calls for the connection test and the profile import go through keepAlive', async () => {
    const tested = Promise.resolve({ ok: true as const, model: 'm' });
    const imported = Promise.resolve({ firstName: 'Ada' });
    vi.mocked(testConnection).mockReturnValue(tested);
    vi.mocked(importProfileFromTex).mockReturnValue(imported);
    const listener = startBackground(async () => null);

    expect(await call(listener, { type: 'llm:test' })).toEqual({ ok: true, model: 'm' });
    expect(await call(listener, { type: 'profile:importTex', tex: '\\documentclass{article}' })).toEqual({
      ok: true,
      profile: { firstName: 'Ada' },
    });
    expect(vi.mocked(keepAlive).mock.calls.map(([work]) => work)).toEqual([tested, imported]);
  });

  it('memory:addNote replies with the rejection message', async () => {
    const listener = startBackground(async () => null);
    expect(await call(listener, { type: 'memory:addNote', text: 'Likes plain answers', source: 'manual' })).toEqual({ ok: true });
    const reply = await call(listener, { type: 'memory:addNote', text: 'x'.repeat(201), source: 'manual' });
    expect(reply).toEqual({ ok: false, message: 'A note can be at most 200 characters' });
    const stored = (await fakeBrowser.storage.local.get('memory')).memory as { notes: { text: string }[] };
    expect(stored.notes.map((n) => n.text)).toEqual(['Likes plain answers']);
  });

  it('panel memory messages edit and delete, and reply with rejection messages', async () => {
    const listener = startBackground(async () => null);
    await call(listener, { type: 'memory:addNote', text: 'one', source: 'manual' });
    const read = async () =>
      (await fakeBrowser.storage.local.get('memory')).memory as { notes: { id: string; text: string }[]; answers: { id: string; answer: string }[] };
    const noteId = (await read()).notes[0]?.id;
    expect(await call(listener, { type: 'memory:updateNote', id: noteId, text: 'uno' })).toEqual({ ok: true });
    expect((await read()).notes[0]?.text).toBe('uno');
    expect(await call(listener, { type: 'memory:updateNote', id: noteId, text: 'x'.repeat(201) })).toEqual({
      ok: false,
      message: 'A note can be at most 200 characters',
    });
    await fakeBrowser.storage.local.set({
      memory: { notes: (await read()).notes, answers: [{ id: 'a1', question: 'Q', section: '', key: 'k', answer: 'v', at: 1 }] },
    });
    expect(await call(listener, { type: 'memory:saveAnswer', id: 'a1', answer: 'w' })).toEqual({ ok: true });
    expect((await read()).answers[0]?.answer).toBe('w');
    expect(await call(listener, { type: 'memory:deleteAnswer', id: 'a1' })).toEqual({ ok: true });
    expect(await call(listener, { type: 'memory:deleteNote', id: noteId })).toEqual({ ok: true });
    const memory = await read();
    expect(memory.answers).toHaveLength(0);
    expect(memory.notes).toHaveLength(0);
  });

  it('memory write messages are refused from a page', async () => {
    const listener = startBackground(async () => null);
    const pageSender = { id: browser.runtime.id, url: 'https://jobs.example.com/apply', tab: { id: 3 } };
    for (const msg of [
      { type: 'memory:updateNote', id: 'x', text: 'y' },
      { type: 'memory:deleteNote', id: 'x' },
      { type: 'memory:saveAnswer', id: 'x', answer: 'y' },
      { type: 'memory:deleteAnswer', id: 'x' },
    ]) {
      expect(await call(listener, msg, pageSender)).toEqual({ __error: 'Not allowed from a page' });
    }
  });

  it('rejects a content script sender for panel-only messages', async () => {
    const listener = startBackground(async () => emptyPrepare());
    const pageSender = { id: browser.runtime.id, url: 'https://jobs.example.com/apply', tab: { id: 3 } };
    const reply = await call(listener, { type: 'autofill:run', tabId: 3, resumeId: null }, pageSender);
    expect(reply).toEqual({ __error: 'Not allowed from a page' });
  });

  it("unreachable top frame reports Applykit can't run on this page", async () => {
    const tab = await browser.tabs.create({ url: 'chrome://extensions/' });
    setFrames([{ frameId: 0, url: 'chrome://extensions/' }]);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const listener = startBackground(async () => {
      throw new Error(NO_RECEIVER);
    });
    const report = (await call(listener, { type: 'autofill:run', tabId: tab.id, resumeId: null })) as AutofillReport;
    expect(report.toCheck).toEqual([{ frameId: 0, id: '', label: 'This page', reason: "Applykit can't run on this page" }]);
    expect(consoleError).toHaveBeenCalledWith('Applykit: frame 0: prepare failed', expect.any(Error));
  });

  it('a run that finishes after navigation writes no report', async () => {
    const tab = await browser.tabs.create({ url: 'https://jobs.example.com/apply/step-1' });
    setFrames([{ frameId: 0, url: 'https://jobs.example.com/apply/step-1' }]);
    let answerPrepare: (result: PrepareResult) => void = () => undefined;
    const listener = startBackground(async (_tabId, message) => {
      if (message.type === 'frame:prepare') return new Promise<PrepareResult>((resolve) => (answerPrepare = resolve));
      return { filled: [], toCheck: [], questions: [] };
    });
    const sendResponse = vi.fn();
    listener({ type: 'autofill:run', tabId: tab.id, resumeId: null }, panelSender(), sendResponse);
    await vi.waitFor(() => expect(browser.tabs.sendMessage).toHaveBeenCalled());

    await browser.tabs.update(tab.id!, { url: 'https://jobs.example.com/apply/step-2' });
    answerPrepare(emptyPrepare());
    await vi.waitFor(() => expect(sendResponse).toHaveBeenCalled());
    expect(await storedReport(tab.id!)).toBeUndefined();
  });

  it('a run on an unchanged page writes its report', async () => {
    const tab = await browser.tabs.create({ url: 'https://jobs.example.com/apply' });
    setFrames([{ frameId: 0, url: 'https://jobs.example.com/apply' }]);
    const listener = startBackground(async (_tabId, message) =>
      message.type === 'frame:prepare' ? emptyPrepare() : { filled: [], toCheck: [], questions: [] },
    );
    await call(listener, { type: 'autofill:run', tabId: tab.id, resumeId: null });
    expect(await storedReport(tab.id!)).toMatchObject({ filled: [], url: 'https://jobs.example.com/apply' });
  });

  it('history state update with a new path clears the report', async () => {
    startBackground(async () => null);
    await browser.storage.session.set({ 'report:5': { filled: [], url: 'https://wd5.example.com/apply/step-1?x=1' } });
    await fakeBrowser.webNavigation.onHistoryStateUpdated.trigger({
      tabId: 5,
      frameId: 0,
      url: 'https://wd5.example.com/apply/step-2?x=1',
    } as Browser.webNavigation.WebNavigationTransitionCallbackDetails);
    await vi.waitFor(async () => expect(await storedReport(5)).toBeUndefined());
  });

  it('history state update with the same path keeps it', async () => {
    startBackground(async () => null);
    await browser.storage.session.set({ 'report:5': { filled: [], url: 'https://wd5.example.com/apply/step-1?x=1' } });
    await fakeBrowser.webNavigation.onHistoryStateUpdated.trigger({
      tabId: 5,
      frameId: 0,
      url: 'https://wd5.example.com/apply/step-1?x=2#review',
    } as Browser.webNavigation.WebNavigationTransitionCallbackDetails);
    await fakeBrowser.webNavigation.onHistoryStateUpdated.trigger({
      tabId: 5,
      frameId: 3,
      url: 'https://wd5.example.com/other',
    } as Browser.webNavigation.WebNavigationTransitionCallbackDetails);
    expect(await storedReport(5)).toMatchObject({ url: 'https://wd5.example.com/apply/step-1?x=1' });
  });

  describe('job source', () => {
    async function storedSource(tabId: number): Promise<unknown> {
      return (await browser.storage.session.get(`source:${tabId}`))[`source:${tabId}`];
    }

    async function commit(tabId: number, url: string): Promise<void> {
      await fakeBrowser.webNavigation.onCommitted.trigger({ tabId, frameId: 0, url } as Browser.webNavigation.WebNavigationTransitionCallbackDetails);
    }

    it('run uses the tab source over the profile default', async () => {
      const tab = await browser.tabs.create({ url: 'https://jobs.example.com/apply' });
      setFrames([{ frameId: 0, url: 'https://jobs.example.com/apply' }]);
      await browser.storage.local.set({ profile: { jobSource: 'Referral' } });
      await browser.storage.session.set({ [`source:${tab.id}`]: { value: 'LinkedIn', host: 'jobs.example.com' } });
      const prepared: Array<{ profile: { jobSource: string } }> = [];
      const listener = startBackground(async (_tabId, message) => {
        if (message.type !== 'frame:prepare') return { filled: [], toCheck: [], questions: [] };
        prepared.push(message as unknown as { profile: { jobSource: string } });
        return emptyPrepare();
      });
      await call(listener, { type: 'autofill:run', tabId: tab.id, resumeId: null });
      expect(prepared[0]?.profile.jobSource).toBe('LinkedIn');

      await browser.storage.session.remove(`source:${tab.id}`);
      await call(listener, { type: 'autofill:run', tabId: tab.id, resumeId: null });
      expect(prepared[1]?.profile.jobSource).toBe('Referral');
    });

    it('source sticks to the tab across pages', async () => {
      startBackground(async () => null);
      await commit(7, 'https://acme.wd1.myworkdayjobs.com/en-US/careers/job/applyManually?source=LinkedIn');
      await vi.waitFor(async () => expect(await storedSource(7)).toEqual({ value: 'LinkedIn', host: 'acme.wd1.myworkdayjobs.com' }));
      await commit(7, 'https://acme.wd1.myworkdayjobs.com/en-US/careers/job/apply');
      await fakeBrowser.webNavigation.onHistoryStateUpdated.trigger({
        tabId: 7,
        frameId: 0,
        url: 'https://acme.wd1.myworkdayjobs.com/en-US/careers/job/apply/step-2',
      } as Browser.webNavigation.WebNavigationTransitionCallbackDetails);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(await storedSource(7)).toEqual({ value: 'LinkedIn', host: 'acme.wd1.myworkdayjobs.com' });
    });

    it('a new site in the same tab drops the old source', async () => {
      startBackground(async () => null);
      await commit(7, 'https://acme.wd1.myworkdayjobs.com/apply?source=LinkedIn');
      await vi.waitFor(async () => expect(await storedSource(7)).toBeDefined());
      await commit(7, 'https://boards.greenhouse.io/other/jobs/1');
      await vi.waitFor(async () => expect(await storedSource(7)).toBeUndefined());
    });

    it('closing the tab drops the source', async () => {
      startBackground(async () => null);
      await browser.storage.session.set({ 'source:9': { value: 'Indeed', host: 'jobs.example.com' } });
      await fakeBrowser.tabs.onRemoved.trigger(9, {} as Parameters<Parameters<typeof browser.tabs.onRemoved.addListener>[0]>[1]);
      await vi.waitFor(async () => expect(await storedSource(9)).toBeUndefined());
    });
  });
});
