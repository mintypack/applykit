import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { browser, type Browser } from 'wxt/browser';
import background from '../../../src/entrypoints/background';
import { keepAlive } from '../../../src/lib/keepAlive';
import { chatJson, chatText, LlmError, testConnection } from '../../../src/lib/llm/client';
import { importProfileFromTex } from '../../../src/lib/profile/importTex';
import { listApplications, saveApplications } from '../../../src/lib/storage/applications';
import { newApplication } from '../../../src/lib/tracker/status';
import type { AutofillReport, PrepareResult } from '../../../src/lib/types';

vi.mock('../../../src/lib/keepAlive', () => ({ keepAlive: vi.fn((work: Promise<unknown>) => work) }));
vi.mock('../../../src/lib/llm/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/lib/llm/client')>()),
  testConnection: vi.fn(),
  chatText: vi.fn(),
  chatJson: vi.fn(),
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

  it('open is called before any await', async () => {
    const listener = startBackground(async () => null);
    let settle: (opened: boolean) => void = () => undefined;
    const open = vi.fn(
      () =>
        new Promise<void>((resolve, reject) => {
          settle = (opened) => (opened ? resolve() : reject(new Error('No user gesture')));
        }),
    );
    Object.assign(browser.sidePanel, { open });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const pageSender = { id: browser.runtime.id, url: 'https://jobs.example.com/apply', tab: { id: 5, windowId: 2 }, frameId: 3 };

    const sendResponse = vi.fn();
    listener({ type: 'draft:open', id: 'af-9' }, pageSender, sendResponse);
    expect(open).toHaveBeenCalledWith({ windowId: 2 });
    await vi.waitFor(async () => expect((await browser.storage.session.get('draftRequest:5'))['draftRequest:5']).toEqual({ frameId: 3, id: 'af-9' }));
    expect(sendResponse).not.toHaveBeenCalled();
    settle(true);
    await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({ opened: true }));

    const refused = vi.fn();
    listener({ type: 'draft:open', id: 'af-10' }, pageSender, refused);
    expect(open).toHaveBeenCalledTimes(2);
    settle(false);
    await vi.waitFor(() => expect(refused).toHaveBeenCalledWith({ opened: false }));
    expect((await browser.storage.session.get('draftRequest:5'))['draftRequest:5']).toEqual({ frameId: 3, id: 'af-10' });
  });

  it("unreachable top frame reports Applykit can't run on this page", async () => {
    const tab = await browser.tabs.create({ url: 'chrome://extensions/' });
    setFrames([{ frameId: 0, url: 'chrome://extensions/' }]);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const listener = startBackground(async () => {
      throw new Error(NO_RECEIVER);
    });
    const report = (await call(listener, { type: 'autofill:run', tabId: tab.id, resumeId: null })) as AutofillReport;
    expect(report.toCheck).toEqual([{ frameId: 0, id: '', label: 'This page', section: '', reason: "Applykit can't run on this page" }]);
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

  it('drafts are removed with the report', async () => {
    startBackground(async () => null);
    await browser.storage.session.set({
      'report:5': { filled: [], url: 'https://wd5.example.com/apply/step-1' },
      'drafts:5': { '0:af-1': { text: 'x', draft: 'x', unverified: [] } },
      'drafts:6': { '0:af-1': { text: 'y', draft: 'y', unverified: [] } },
    });
    await fakeBrowser.webNavigation.onHistoryStateUpdated.trigger({
      tabId: 5,
      frameId: 0,
      url: 'https://wd5.example.com/apply/step-2',
    } as Browser.webNavigation.WebNavigationTransitionCallbackDetails);
    await vi.waitFor(async () => expect((await browser.storage.session.get('drafts:5'))['drafts:5']).toBeUndefined());
    expect((await browser.storage.session.get('drafts:6'))['drafts:6']).toBeDefined();

    await browser.storage.session.set({ 'drafts:15': { '0:af-1': { text: 'x', draft: 'x', unverified: [] } } });
    await fakeBrowser.webNavigation.onCommitted.trigger({
      tabId: 15,
      frameId: 0,
      url: 'https://wd5.example.com/apply/step-3',
    } as Browser.webNavigation.WebNavigationTransitionCallbackDetails);
    await vi.waitFor(async () => expect((await browser.storage.session.get('drafts:15'))['drafts:15']).toBeUndefined());
  });

  it('a request left from page A does not draft or switch the panel after navigation to page B', async () => {
    startBackground(async () => null);
    const request = { frameId: 0, id: 'af-9' };
    await browser.storage.session.set({ 'report:5': { filled: [], url: 'https://wd5.example.com/apply/step-1' }, 'draftRequest:5': request });
    await fakeBrowser.webNavigation.onHistoryStateUpdated.trigger({
      tabId: 5,
      frameId: 0,
      url: 'https://wd5.example.com/apply/step-2',
    } as Browser.webNavigation.WebNavigationTransitionCallbackDetails);
    await vi.waitFor(async () => expect((await browser.storage.session.get('report:5'))['report:5']).toBeUndefined());
    expect((await browser.storage.session.get('draftRequest:5'))['draftRequest:5']).toBeUndefined();

    await browser.storage.session.set({ 'report:15': { filled: [], url: 'https://jobs.example.com/a' }, 'draftRequest:15': request });
    await fakeBrowser.webNavigation.onCommitted.trigger({
      tabId: 15,
      frameId: 0,
      url: 'https://jobs.example.com/b',
    } as Browser.webNavigation.WebNavigationTransitionCallbackDetails);
    await vi.waitFor(async () => expect((await browser.storage.session.get('report:15'))['report:15']).toBeUndefined());
    expect((await browser.storage.session.get('draftRequest:15'))['draftRequest:15']).toBeUndefined();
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

  describe('learning', () => {
    const TAB = 11;
    const contentSender = (frameId = 0) => ({ id: browser.runtime.id, url: 'https://jobs.example.com/apply', tab: { id: TAB }, frameId });
    const WHY = { frameId: 0, id: 'af-2', label: 'Why do you want this job?', section: '', kind: 'text', source: 'llm' };
    const TEAM = { frameId: 0, id: 'af-3', label: 'Which team are you joining?', section: 'About you', kind: 'text', reason: 'Not sure' };
    const NAME = { frameId: 0, id: 'af-1', label: 'First Name', section: '', kind: 'text', source: 'rule' };

    async function seedReport(): Promise<void> {
      await browser.storage.session.set({
        [`report:${TAB}`]: { filled: [NAME, WHY], toCheck: [TEAM], questions: [], errors: [], at: 1, url: 'https://jobs.example.com/apply' },
      });
    }

    async function memory() {
      return ((await fakeBrowser.storage.local.get('memory')).memory ?? { answers: [] }) as { answers: { key: string; question: string; answer: string }[] };
    }

    async function remembered() {
      return ((await browser.storage.session.get('remembered')).remembered ?? []) as { undoId: string; text: string }[];
    }

    it('background keeps the learn count on the stored report', async () => {
      const listener = startBackground(async () => null);
      await seedReport();
      expect(await call(listener, { type: 'memory:learnAnswer', frameId: 0, id: 'af-2', answer: 'Because of the team' }, contentSender())).toBeNull();
      expect(await storedReport(TAB)).toMatchObject({ learned: 1, url: 'https://jobs.example.com/apply' });
      expect((await memory()).answers).toEqual([
        expect.objectContaining({ question: 'Why do you want this job?', section: '', key: ' | why do you want this job', answer: 'Because of the team' }),
      ]);
      expect((await remembered()).map((e) => e.text)).toEqual(['Remembered: Why do you want this job?: Because of the team']);

      await call(listener, { type: 'memory:learnAnswer', frameId: 0, id: 'af-3', answer: 'Platform' }, contentSender());
      expect(await storedReport(TAB)).toMatchObject({ learned: 2 });
      expect((await memory()).answers.map((a) => a.key)).toContain('about you | which team are you joining');
    });

    it('background drops a learn for a field not in the report', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const listener = startBackground(async () => null);
      await seedReport();
      await call(listener, { type: 'memory:learnAnswer', frameId: 0, id: 'af-9', answer: 'Anything' }, contentSender());
      await call(listener, { type: 'memory:learnAnswer', frameId: 0, id: 'af-1', answer: 'Augusta' }, contentSender());
      await call(listener, { type: 'memory:learnAnswer', frameId: 0, id: '', answer: 'Captcha text' }, contentSender());
      await call(listener, { type: 'memory:learnAnswer', frameId: 0, id: 'af-2', answer: '12345' }, contentSender());
      await call(listener, { type: 'memory:learnAnswer', frameId: 0, id: 'af-2', answer: 'x'.repeat(201) }, contentSender());
      expect((await memory()).answers).toEqual([]);
      expect(await remembered()).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(5);
      expect(JSON.stringify(warn.mock.calls)).not.toContain('Augusta');
    });

    it("background drops a learn whose frameId is not the sender's", async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const listener = startBackground(async () => null);
      await seedReport();
      await call(listener, { type: 'memory:learnAnswer', frameId: 0, id: 'af-2', answer: 'Because' }, contentSender(4));
      expect((await memory()).answers).toEqual([]);
      expect(await storedReport(TAB)).not.toHaveProperty('learned');
    });

    it('background stops after 20 learns in a run', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const listener = startBackground(async () => null);
      await seedReport();
      await Promise.all(
        Array.from({ length: 21 }, (_, i) =>
          call(listener, { type: 'memory:learnAnswer', frameId: 0, id: 'af-2', answer: `answer ${i + 1}` }, contentSender()),
        ),
      );
      expect(await storedReport(TAB)).toMatchObject({ learned: 20 });
      expect((await memory()).answers.map((a) => a.answer)).toEqual(['answer 20']);
    });

    it('undo and dismiss are refused from a page', async () => {
      const listener = startBackground(async () => null);
      const pageSender = contentSender();
      expect(await call(listener, { type: 'memory:undo', undoId: 'x' }, pageSender)).toEqual({ __error: 'Not allowed from a page' });
      expect(await call(listener, { type: 'memory:dismiss', undoId: 'x' }, pageSender)).toEqual({ __error: 'Not allowed from a page' });
    });

    it('undo reverses only its own entry', async () => {
      const listener = startBackground(async () => null);
      await seedReport();
      await call(listener, { type: 'memory:learnAnswer', frameId: 0, id: 'af-2', answer: 'Because' }, contentSender());
      await call(listener, { type: 'memory:learnAnswer', frameId: 0, id: 'af-3', answer: 'Platform' }, contentSender());
      const [first] = await remembered();
      expect(await call(listener, { type: 'memory:undo', undoId: first?.undoId })).toBeNull();
      expect((await memory()).answers.map((a) => a.answer)).toEqual(['Platform']);
      expect((await remembered()).map((e) => e.text)).toEqual(['Remembered: Which team are you joining?: Platform']);
    });

    it('a panel edit queued right after a learn is not erased by undo of that learn', async () => {
      const listener = startBackground(async () => null);
      await seedReport();
      const key = ' | why do you want this job';
      await fakeBrowser.storage.local.set({ memory: { notes: [], answers: [{ id: 'a1', question: WHY.label, section: '', key, answer: 'Old', at: 1 }] } });
      let edited = false;
      // The owner saves an edit the moment the learned answer lands in memory
      browser.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !('memory' in changes) || edited) return;
        edited = true;
        void call(listener, { type: 'memory:saveAnswer', id: 'a1', answer: 'My edit' });
      });
      await call(listener, { type: 'memory:learnAnswer', frameId: 0, id: 'af-2', answer: 'Because' }, contentSender());
      await vi.waitFor(async () => expect((await memory()).answers.map((a) => a.answer)).toEqual(['My edit']));
      const [entry] = await remembered();
      await call(listener, { type: 'memory:undo', undoId: entry?.undoId });
      expect((await memory()).answers.map((a) => a.answer)).toEqual(['My edit']);
    });

    it('dismiss drops the entry and keeps the answer', async () => {
      const listener = startBackground(async () => null);
      await seedReport();
      await call(listener, { type: 'memory:learnAnswer', frameId: 0, id: 'af-2', answer: 'Because' }, contentSender());
      const [entry] = await remembered();
      expect(await call(listener, { type: 'memory:dismiss', undoId: entry?.undoId })).toBeNull();
      expect(await remembered()).toEqual([]);
      expect((await memory()).answers.map((a) => a.answer)).toEqual(['Because']);
    });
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
      await browser.storage.session.set({ [`source:${tab.id}`]: 'LinkedIn' });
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
      await vi.waitFor(async () => expect(await storedSource(7)).toBe('LinkedIn'));
      await commit(7, 'https://acme.wd1.myworkdayjobs.com/en-US/careers/job/apply');
      await fakeBrowser.webNavigation.onHistoryStateUpdated.trigger({
        tabId: 7,
        frameId: 0,
        url: 'https://acme.wd1.myworkdayjobs.com/en-US/careers/job/apply/step-2',
      } as Browser.webNavigation.WebNavigationTransitionCallbackDetails);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(await storedSource(7)).toBe('LinkedIn');
    });

    it('a new site in the same tab drops the old source', async () => {
      startBackground(async () => null);
      await commit(7, 'https://acme.wd1.myworkdayjobs.com/apply?source=LinkedIn');
      await vi.waitFor(async () => expect(await storedSource(7)).toBeDefined());
      await commit(7, 'https://boards.greenhouse.io/other/jobs/1');
      await vi.waitFor(async () => expect(await storedSource(7)).toBeUndefined());
    });

    it('closing the tab drops the source and its host', async () => {
      startBackground(async () => null);
      await browser.storage.session.set({ 'source:9': 'Indeed', 'host:9': 'jobs.example.com' });
      await fakeBrowser.tabs.onRemoved.trigger(9, {} as Parameters<Parameters<typeof browser.tabs.onRemoved.addListener>[0]>[1]);
      await vi.waitFor(async () => expect(await storedSource(9)).toBeUndefined());
      expect((await browser.storage.session.get('host:9'))['host:9']).toBeUndefined();
    });
  });
});

describe('posting capture', () => {
  const URL_DESC = 'https://jobs.example.com/jobs/1';
  const LONG = 'Responsibilities include design. '.repeat(60);

  function pageText(text: string, title = 'Backend Engineer') {
    return async (_tabId: number, message: { type: string }) =>
      message.type === 'page:text' ? { title, text } : { filled: [], toCheck: [], questions: [] };
  }

  async function storedPosting(tabId: number): Promise<unknown> {
    return (await browser.storage.session.get(`posting:${tabId}`))[`posting:${tabId}`];
  }

  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
  });

  it('forced capture stores any page', async () => {
    const tab = await browser.tabs.create({ url: URL_DESC });
    const listener = startBackground(pageText('short page'));
    expect(await call(listener, { type: 'posting:capture', tabId: tab.id, force: false })).toBeNull();
    expect(await storedPosting(tab.id!)).toBeUndefined();

    const reply = await call(listener, { type: 'posting:capture', tabId: tab.id, force: true });
    expect(reply).toMatchObject({ url: URL_DESC, title: 'Backend Engineer', text: 'short page' });
    expect(await storedPosting(tab.id!)).toEqual(reply);
    expect(browser.tabs.sendMessage).toHaveBeenCalledWith(tab.id, { type: 'page:text' }, { frameId: 0 });
  });

  describe('on navigation', () => {
    const POSTING = { url: URL_DESC, title: 'Backend Engineer', text: LONG, at: 1 };

    async function commit(tabId: number, url: string): Promise<void> {
      await fakeBrowser.webNavigation.onCommitted.trigger({ tabId, frameId: 0, url } as Browser.webNavigation.WebNavigationTransitionCallbackDetails);
    }

    async function postingState(tabId: number): Promise<Record<string, unknown>> {
      return browser.storage.session.get([`posting:${tabId}`, `postingLocked:${tabId}`]);
    }

    it('a page on another host drops the posting and its lock', async () => {
      startBackground(async () => null);
      await commit(4, URL_DESC);
      await vi.waitFor(async () => expect((await browser.storage.session.get('host:4'))['host:4']).toBe('jobs.example.com'));
      await browser.storage.session.set({ 'posting:4': POSTING, 'postingLocked:4': true });
      await commit(4, 'https://boards.greenhouse.io/other/jobs/2');
      await vi.waitFor(async () => expect(await postingState(4)).toEqual({}));
    });

    it('a page on the same host keeps the posting and its lock', async () => {
      startBackground(async () => null);
      await commit(4, URL_DESC);
      await vi.waitFor(async () => expect((await browser.storage.session.get('host:4'))['host:4']).toBe('jobs.example.com'));
      await browser.storage.session.set({ 'posting:4': POSTING, 'postingLocked:4': true });
      await commit(4, 'https://jobs.example.com/apply');
      await fakeBrowser.webNavigation.onHistoryStateUpdated.trigger({
        tabId: 4,
        frameId: 0,
        url: 'https://jobs.example.com/apply/step-2',
      } as Browser.webNavigation.WebNavigationTransitionCallbackDetails);
      await commit(4, 'https://jobs.example.com/apply/step-3');
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(await postingState(4)).toEqual({ 'posting:4': POSTING, 'postingLocked:4': true });
    });

    it('the first page of a tab keeps a posting copied from the tab it came from', async () => {
      startBackground(async () => null);
      await browser.storage.session.set({ 'posting:4': POSTING });
      await commit(4, 'https://acme.wd1.myworkdayjobs.com/apply');
      await fakeBrowser.webNavigation.onCommitted.trigger({
        tabId: 4,
        frameId: 2,
        url: 'https://widgets.example.net/chat',
      } as Browser.webNavigation.WebNavigationTransitionCallbackDetails);
      await vi.waitFor(async () => expect((await browser.storage.session.get('host:4'))['host:4']).toBe('acme.wd1.myworkdayjobs.com'));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(await storedPosting(4)).toEqual(POSTING);
    });
  });

  it('an unforced capture stores a page that looks like a posting', async () => {
    const tab = await browser.tabs.create({ url: URL_DESC });
    const listener = startBackground(pageText(LONG));
    expect(await call(listener, { type: 'posting:capture', tabId: tab.id, force: false })).toMatchObject({ text: LONG });
  });

  it('a long legal page after a run does not replace the posting', async () => {
    const tab = await browser.tabs.create({ url: 'https://jobs.example.com/apply' });
    setFrames([{ frameId: 0, url: 'https://jobs.example.com/apply' }]);
    const listener = startBackground(pageText('legal text. '.repeat(300), 'Terms'));
    const posting = { url: URL_DESC, title: 'Backend Engineer', text: LONG, at: 1 };
    await browser.storage.session.set({ [`posting:${tab.id}`]: posting });
    await call(listener, { type: 'autofill:run', tabId: tab.id, resumeId: null });

    expect(await call(listener, { type: 'posting:capture', tabId: tab.id, force: false })).toBeNull();
    expect(await storedPosting(tab.id!)).toEqual(posting);
  });

  it('the lock holds when no posting existed at the first run', async () => {
    const tab = await browser.tabs.create({ url: 'https://jobs.example.com/apply' });
    setFrames([{ frameId: 0, url: 'https://jobs.example.com/apply' }]);
    const listener = startBackground(pageText(LONG, 'Voluntary Disclosures'));
    await call(listener, { type: 'autofill:run', tabId: tab.id, resumeId: null });
    expect((await browser.storage.session.get(`postingLocked:${tab.id}`))[`postingLocked:${tab.id}`]).toBe(true);

    expect(await call(listener, { type: 'posting:capture', tabId: tab.id, force: false })).toBeNull();
    expect(await storedPosting(tab.id!)).toBeUndefined();
    expect(await call(listener, { type: 'posting:capture', tabId: tab.id, force: true })).toMatchObject({ title: 'Voluntary Disclosures' });
  });

  it('a run that starts while a capture waits on the page keeps the old posting', async () => {
    const tab = await browser.tabs.create({ url: URL_DESC });
    let answer: (reply: { title: string; text: string }) => void = () => undefined;
    const listener = startBackground(async (_tabId, message) =>
      message.type === 'page:text' ? new Promise((resolve) => (answer = resolve as typeof answer)) : null,
    );
    const posting = { url: URL_DESC, title: 'Backend Engineer', text: LONG, at: 1 };
    await browser.storage.session.set({ [`posting:${tab.id}`]: posting });
    const sendResponse = vi.fn();
    listener({ type: 'posting:capture', tabId: tab.id, force: false }, panelSender(), sendResponse);
    await vi.waitFor(() => expect(browser.tabs.sendMessage).toHaveBeenCalled());

    await browser.storage.session.set({ [`postingLocked:${tab.id}`]: true });
    answer({ title: 'Terms', text: 'legal text. '.repeat(300) });
    await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith(null));
    expect(await storedPosting(tab.id!)).toEqual(posting);
  });

  it('pasting blank text is rejected and stores nothing', async () => {
    const tab = await browser.tabs.create({ url: URL_DESC });
    const listener = startBackground(async () => null);
    expect(await call(listener, { type: 'posting:paste', tabId: tab.id, text: '  \n ' })).toEqual({ __error: 'Paste the posting text first' });
    expect(await storedPosting(tab.id!)).toBeUndefined();
  });

  it('posting survives navigation to the apply page', async () => {
    startBackground(async () => null);
    await browser.storage.session.set({ 'posting:5': { url: URL_DESC, title: 'T', text: LONG, at: 1 } });
    await fakeBrowser.webNavigation.onCommitted.trigger({
      tabId: 5,
      frameId: 0,
      url: 'https://jobs.example.com/apply',
    } as Browser.webNavigation.WebNavigationTransitionCallbackDetails);
    await fakeBrowser.webNavigation.onHistoryStateUpdated.trigger({
      tabId: 5,
      frameId: 0,
      url: 'https://jobs.example.com/apply/step-2',
    } as Browser.webNavigation.WebNavigationTransitionCallbackDetails);
    expect(await storedPosting(5)).toMatchObject({ url: URL_DESC });
  });

  it('pasted text is stored with the tab url and title, capped', async () => {
    const tab = await browser.tabs.create({ url: URL_DESC });
    await browser.tabs.update(tab.id!, { title: 'Pasted Job' } as never);
    const listener = startBackground(async () => null);
    const reply = (await call(listener, { type: 'posting:paste', tabId: tab.id, text: `  ${'x'.repeat(9000)} ` })) as { url: string; text: string };
    expect(reply.url).toBe(URL_DESC);
    expect(reply.text).toHaveLength(8000);
    expect(await storedPosting(tab.id!)).toEqual(reply);
  });

  it('closing the tab removes the posting, its lock and a draft request', async () => {
    startBackground(async () => null);
    await browser.storage.session.set({
      'posting:9': { url: URL_DESC, title: 'T', text: 'x', at: 1 },
      'postingLocked:9': true,
      'draftRequest:9': { frameId: 0, id: 'af-1' },
    });
    await fakeBrowser.tabs.onRemoved.trigger(9, {} as Parameters<Parameters<typeof browser.tabs.onRemoved.addListener>[0]>[1]);
    await vi.waitFor(async () => expect(await storedPosting(9)).toBeUndefined());
    expect((await browser.storage.session.get('postingLocked:9'))['postingLocked:9']).toBeUndefined();
    expect((await browser.storage.session.get('draftRequest:9'))['draftRequest:9']).toBeUndefined();
  });
});

describe('drafts', () => {
  const URL_FORM = 'https://jobs.example.com/apply';

  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
    vi.mocked(keepAlive).mockClear();
    vi.mocked(chatText).mockReset();
  });

  const request = (tabId: number) => ({ type: 'draft:make', tabId, question: 'Why us?', maxLength: null, note: null });

  it('draft runs inside keepAlive', async () => {
    const answer = Promise.resolve('Because I built billing in 2022.');
    vi.mocked(chatText).mockReturnValue(answer);
    const listener = startBackground(async () => null);
    const reply = await call(listener, request(5));
    expect(reply).toEqual({ ok: true, text: 'Because I built billing in 2022.', unverified: ['2022'] });
    expect(vi.mocked(keepAlive).mock.calls.map(([work]) => work)).toEqual([answer]);
  });

  it('a number only in the posting is unverified', async () => {
    await browser.storage.session.set({ 'posting:5': { url: URL_FORM, title: 'T', text: 'Team of 5 engineers.', at: 1 } });
    vi.mocked(chatText).mockResolvedValue('I would join a team of 5.');
    const listener = startBackground(async () => null);
    expect(await call(listener, request(5))).toEqual({ ok: true, text: 'I would join a team of 5.', unverified: ['5'] });
  });

  it('the draft prompt gets the posting, the master, and every note', async () => {
    await browser.storage.session.set({ 'posting:5': { url: URL_FORM, title: 'Backend Engineer', text: 'Work on payments.', at: 1 } });
    await browser.storage.local.set({
      master: { text: 'Built billing.', updatedAt: 1 },
      memory: {
        notes: [
          { id: 'a', text: 'Manual note', source: 'manual', at: 1 },
          { id: 'b', text: 'Learned note', source: 'learned', at: 2 },
        ],
        answers: [],
      },
    });
    vi.mocked(chatText).mockResolvedValue('Fine.');
    const listener = startBackground(async () => null);
    await call(listener, request(5));
    const messages = vi.mocked(chatText).mock.calls[0]?.[2] ?? [];
    expect(messages[0]?.content).toContain('Manual note');
    expect(messages[0]?.content).toContain('Learned note');
    expect(messages[1]?.content).toContain('Work on payments.');
    expect(messages[1]?.content).toContain('Built billing.');
  });

  it('a model failure replies with the message and hint', async () => {
    vi.mocked(chatText).mockRejectedValue(new LlmError('Could not reach the model', { hint: 'Check Ollama' }));
    const listener = startBackground(async () => null);
    expect(await call(listener, request(5))).toEqual({ ok: false, message: 'Could not reach the model', hint: 'Check Ollama' });
  });

  it('draft messages are refused from a page', async () => {
    const listener = startBackground(async () => null);
    const page = { id: browser.runtime.id, url: URL_FORM, tab: { id: 5 } };
    expect(await call(listener, request(5), page)).toEqual({ __error: 'Not allowed from a page' });
    expect(chatText).not.toHaveBeenCalled();
  });

  it('insert logs the answer', async () => {
    const tab = await browser.tabs.create({ url: URL_FORM });
    const sent: unknown[] = [];
    const listener = startBackground(async (_tabId, message) => {
      sent.push(message);
      return { ok: true };
    });
    const reply = await call(listener, {
      type: 'draft:insert',
      tabId: tab.id,
      frameId: 2,
      id: 'af-3',
      question: 'Why us?',
      text: 'Because payments.',
      draft: 'Because payments.',
    });
    expect(reply).toEqual({ ok: true });
    expect(sent).toEqual([{ type: 'frame:insert', id: 'af-3', text: 'Because payments.' }]);
    expect(browser.tabs.sendMessage).toHaveBeenCalledWith(tab.id, expect.anything(), { frameId: 2 });
    const log = (await browser.storage.local.get('answerLog')).answerLog as { question: string; answer: string; url: string }[];
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ question: 'Why us?', answer: 'Because payments.', url: URL_FORM });
  });

  it('draft insert attaches the answer to the tracked job', async () => {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase('applykit');
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    const tracked = newApplication({ title: 'Engineer', company: 'Acme', postingUrl: 'https://jobs.example.com' });
    const other = newApplication({ title: 'Designer', company: 'Acme', postingUrl: 'https://jobs.example.com/jobs/2' });
    await saveApplications([tracked, other]);
    const tab = await browser.tabs.create({ url: URL_FORM });
    const listener = startBackground(async () => ({ ok: true }));
    const reply = await call(listener, {
      type: 'draft:insert',
      tabId: tab.id,
      frameId: 0,
      id: 'af-3',
      question: 'Why us?',
      text: 'Because payments.',
      draft: 'Because payments.',
    });
    expect(reply).toEqual({ ok: true });
    const log = (await browser.storage.local.get('answerLog')).answerLog as { at: number }[];
    const answers = (await listApplications()).find((app) => app.id === tracked.id)?.answers;
    expect(answers).toEqual([{ question: 'Why us?', answer: 'Because payments.', at: log[0]?.at }]);
    expect((await listApplications()).find((app) => app.id === other.id)?.answers).toEqual([]);
  });

  it('a failed insert replies with the reason and logs nothing', async () => {
    const tab = await browser.tabs.create({ url: URL_FORM });
    const listener = startBackground(async () => ({ ok: false, reason: 'Field not found, run autofill again' }));
    const reply = await call(listener, {
      type: 'draft:insert',
      tabId: tab.id,
      frameId: 0,
      id: 'af-9',
      question: 'Why us?',
      text: 'x',
      draft: 'x',
    });
    expect(reply).toEqual({ ok: false, message: 'Field not found, run autofill again' });
    expect((await browser.storage.local.get('answerLog')).answerLog).toBeUndefined();
  });
});

describe('style notes and merging', () => {
  const URL_FORM = 'https://jobs.example.com/apply';
  const full = () => Array.from({ length: 300 }, (_, i) => ({ id: `n${i}`, text: `note ${i}`, source: 'style', at: i + 1 }));
  const readNotes = async () =>
    ((await fakeBrowser.storage.local.get('memory')).memory as { notes: { text: string; source: string; at: number }[] } | undefined)?.notes ?? [];

  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
    vi.mocked(chatText).mockReset();
    vi.mocked(chatJson).mockReset();
  });

  it('insert replies before the style note call finishes', async () => {
    const tab = await browser.tabs.create({ url: URL_FORM });
    let finish: (text: string) => void = () => undefined;
    vi.mocked(chatText).mockReturnValue(new Promise<string>((resolve) => (finish = resolve)));
    const listener = startBackground(async () => ({ ok: true }));
    const reply = await call(listener, {
      type: 'draft:insert',
      tabId: tab.id,
      frameId: 0,
      id: 'af-1',
      question: 'Why us?',
      text: 'I used Kafka.',
      draft: 'I leveraged Kafka.',
    });
    expect(reply).toEqual({ ok: true });
    await vi.waitFor(() => expect(chatText).toHaveBeenCalled());
    expect(await readNotes()).toEqual([]);
    finish('Avoid the word "leveraged".');
    await vi.waitFor(async () => expect((await readNotes()).map((n) => n.text)).toEqual(['Avoid the word "leveraged".']));
    expect((await readNotes())[0]?.source).toBe('style');
    const remembered = (await fakeBrowser.storage.session.get('remembered')).remembered as { undo: { kind: string } }[];
    expect(remembered.map((e) => e.undo.kind)).toEqual(['note']);
  });

  it('addNote at the cap merges then adds', async () => {
    await fakeBrowser.storage.local.set({ memory: { notes: full(), answers: [] } });
    vi.mocked(chatJson).mockResolvedValue({ notes: Array.from({ length: 100 }, (_, i) => `merged ${i}`) });
    const listener = startBackground(async () => null);
    expect(await call(listener, { type: 'memory:addNote', text: 'fresh', source: 'manual' })).toEqual({ ok: true });
    const notes = await readNotes();
    expect(notes).toHaveLength(101);
    expect(notes.at(-1)?.text).toBe('fresh');
    expect(notes[0]?.source).toBe('style');
    const remembered = (await fakeBrowser.storage.session.get('remembered')).remembered as { text: string; undo: { kind: string } }[];
    expect(remembered).toHaveLength(1);
    expect(remembered[0]).toMatchObject({ text: 'Memory tidied: 300 style notes merged', undo: { kind: 'merge' } });
  });

  it('a merge at the cap merges only style notes and leaves manual notes as they are', async () => {
    const manual = Array.from({ length: 150 }, (_, i) => ({ id: `m${i}`, text: `fact ${i}`, source: 'manual', at: 2 * i + 1 }));
    const style = Array.from({ length: 150 }, (_, i) => ({ id: `s${i}`, text: `style ${i}`, source: 'style', at: 2 * i + 2 }));
    await fakeBrowser.storage.local.set({ memory: { notes: [...manual, ...style], answers: [] } });
    vi.mocked(chatJson).mockResolvedValue({ notes: Array.from({ length: 50 }, (_, i) => `merged ${i}`) });
    const listener = startBackground(async () => null);
    expect(await call(listener, { type: 'memory:addNote', text: 'fresh', source: 'manual' })).toEqual({ ok: true });
    const sent = vi.mocked(chatJson).mock.calls[0]?.[2].at(-1)?.content ?? '';
    expect(sent).toContain('style 0');
    expect(sent).not.toContain('fact 0');
    const notes = await readNotes();
    expect(notes.filter((n) => n.source === 'manual').slice(0, 150)).toEqual(manual);
    expect(notes.filter((n) => n.source === 'style').map((n) => n.text)).toEqual(Array.from({ length: 50 }, (_, i) => `merged ${i}`));
    expect(notes.at(-1)).toMatchObject({ text: 'fresh', source: 'manual' });
    const remembered = (await fakeBrowser.storage.session.get('remembered')).remembered as { text: string }[];
    expect(remembered[0]?.text).toBe('Memory tidied: 150 style notes merged');
  });

  it('a memory full of manual notes asks no model and says Memory is full. Delete a note first.', async () => {
    await fakeBrowser.storage.local.set({ memory: { notes: full().map((n) => ({ ...n, source: 'manual' })), answers: [] } });
    const listener = startBackground(async () => null);
    expect(await call(listener, { type: 'memory:addNote', text: 'fresh', source: 'manual' })).toEqual({
      ok: false,
      message: 'Memory is full. Delete a note first.',
    });
    expect(chatJson).not.toHaveBeenCalled();
    expect(await readNotes()).toHaveLength(300);
  });

  it('a rejected merge replies Memory is full. Delete a note first.', async () => {
    await fakeBrowser.storage.local.set({ memory: { notes: full(), answers: [] } });
    vi.mocked(chatJson).mockResolvedValue({ notes: full().map((n) => n.text) });
    const listener = startBackground(async () => null);
    expect(await call(listener, { type: 'memory:addNote', text: 'fresh', source: 'manual' })).toEqual({
      ok: false,
      message: 'Memory is full. Delete a note first.',
    });
    expect(await readNotes()).toHaveLength(300);
  });

  it('undo of a merge restores the old notes', async () => {
    await fakeBrowser.storage.local.set({ memory: { notes: full(), answers: [] } });
    vi.mocked(chatJson).mockResolvedValue({ notes: Array.from({ length: 100 }, (_, i) => `merged ${i}`) });
    const listener = startBackground(async () => null);
    await call(listener, { type: 'memory:addNote', text: 'fresh', source: 'manual' });
    const remembered = (await fakeBrowser.storage.session.get('remembered')).remembered as { undoId: string }[];
    await call(listener, { type: 'memory:undo', undoId: remembered[0]?.undoId });
    const notes = await readNotes();
    expect(notes).toHaveLength(301);
    expect(notes[0]?.text).toBe('note 0');
    expect(notes.at(-1)?.text).toBe('fresh');
  });

  const insertEdited = async (listener: Listener, tabId: number | undefined) =>
    call(listener, { type: 'draft:insert', tabId, frameId: 0, id: 'af-1', question: 'Why us?', text: 'I used Kafka.', draft: 'I leveraged Kafka.' });

  it('a style note at the cap merges then learns', async () => {
    const tab = await browser.tabs.create({ url: URL_FORM });
    await fakeBrowser.storage.local.set({ memory: { notes: full(), answers: [] } });
    vi.mocked(chatText).mockResolvedValue('Avoid the word "leveraged".');
    vi.mocked(chatJson).mockResolvedValue({ notes: Array.from({ length: 100 }, (_, i) => `merged ${i}`) });
    const listener = startBackground(async () => ({ ok: true }));
    await insertEdited(listener, tab.id);
    await vi.waitFor(async () => expect((await readNotes()).at(-1)?.text).toBe('Avoid the word "leveraged".'));
    expect(await readNotes()).toHaveLength(101);
    const remembered = (await fakeBrowser.storage.session.get('remembered')).remembered as { undo: { kind: string } }[];
    expect(remembered.map((e) => e.undo.kind)).toEqual(['merge', 'note']);
  });

  it('a style note is dropped when the merge is rejected', async () => {
    const tab = await browser.tabs.create({ url: URL_FORM });
    await fakeBrowser.storage.local.set({ memory: { notes: full(), answers: [] } });
    vi.mocked(chatText).mockResolvedValue('Avoid the word "leveraged".');
    vi.mocked(chatJson).mockResolvedValue({ notes: full().map((n) => n.text) });
    const listener = startBackground(async () => ({ ok: true }));
    await insertEdited(listener, tab.id);
    await vi.waitFor(() => expect(chatJson).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await readNotes()).toHaveLength(300);
    expect((await fakeBrowser.storage.session.get('remembered')).remembered).toBeUndefined();
  });

  it('memory:addNote with over-length text makes no model call', async () => {
    await fakeBrowser.storage.local.set({ memory: { notes: full(), answers: [] } });
    const listener = startBackground(async () => null);
    expect(await call(listener, { type: 'memory:addNote', text: 'x'.repeat(201), source: 'manual' })).toEqual({
      ok: false,
      message: 'A note can be at most 200 characters',
    });
    expect(chatJson).not.toHaveBeenCalled();
  });
});

describe('e2e insert hook', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
    vi.stubEnv('MODE', 'e2e');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    globalThis.applykitTest = undefined;
  });

  it('a question with no stored draft is an error, not an insert', async () => {
    const tab = await browser.tabs.create({ url: 'https://jobs.example.com/apply' });
    const question = { frameId: 0, id: 'af-1', label: 'Why us?', section: '', maxLength: null };
    await browser.storage.session.set({ [`report:${tab.id}`]: { filled: [], toCheck: [], questions: [question], url: 'https://jobs.example.com/apply' } });
    const sent: string[] = [];
    startBackground(async (_tabId, message) => {
      sent.push(message.type);
      return { ok: true };
    });
    await expect(globalThis.applykitTest?.insert(tab.id ?? 0, 0, 'af-1', 'Because.')).rejects.toThrow('no stored draft');
    expect(sent).toEqual([]);
  });
});

describe('match:keywords', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
    vi.mocked(chatJson).mockReset();
  });

  it('with no posting replies with an error', async () => {
    const listener = startBackground(async () => null);
    expect(await call(listener, { type: 'match:keywords', tabId: 7 })).toEqual({ ok: false, message: 'No posting for this page yet' });
    expect(chatJson).not.toHaveBeenCalled();
  });

  it('returns the extracted keywords', async () => {
    const posting = { url: 'https://jobs.example.com/1', title: 'Frontend Engineer', text: 'We use TypeScript and React. GraphQL is a plus.', at: 1 };
    await browser.storage.session.set({ 'posting:7': posting });
    vi.mocked(chatJson).mockResolvedValue({
      title: 'Frontend Engineer',
      company: 'Globex',
      location: 'Remote',
      high: [{ term: 'TypeScript' }, { term: 'React' }],
      low: [{ term: 'GraphQL' }],
    });
    const listener = startBackground(async () => null);
    expect(await call(listener, { type: 'match:keywords', tabId: 7 })).toEqual({
      ok: true,
      keywords: {
        title: 'Frontend Engineer',
        company: 'Globex',
        location: 'Remote',
        high: [{ term: 'TypeScript', variants: [] }, { term: 'React', variants: [] }],
        low: [{ term: 'GraphQL', variants: [] }],
      },
    });
  });

  it('turns a reply with no keywords into a message', async () => {
    await browser.storage.session.set({ 'posting:7': { url: 'https://jobs.example.com/3', title: 'Dev', text: 'Yet another posting text', at: 1 } });
    vi.mocked(chatJson).mockResolvedValue({ high: [], low: [] });
    const listener = startBackground(async () => null);
    expect(await call(listener, { type: 'match:keywords', tabId: 7 })).toEqual({
      ok: false,
      message: 'The model found no keywords in this posting',
    });
  });

  it('turns a model failure into a reply', async () => {
    await browser.storage.session.set({ 'posting:7': { url: 'https://jobs.example.com/2', title: 'Dev', text: 'A different posting text', at: 1 } });
    vi.mocked(chatJson).mockRejectedValue(new LlmError('Could not reach the model', { hint: 'Check Ollama' }));
    const listener = startBackground(async () => null);
    expect(await call(listener, { type: 'match:keywords', tabId: 7 })).toEqual({
      ok: false,
      message: 'Could not reach the model',
      hint: 'Check Ollama',
    });
  });
});
