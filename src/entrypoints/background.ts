import { importProfileFromTex } from '@/lib/profile/importTex';
import { listen, sendToFrame } from '@/lib/messaging';
import { LlmError, testConnection } from '@/lib/llm/client';
import { makeDraft } from '@/lib/answers/draft';
import { learnStyleNote, mergeNotes } from '@/lib/answers/styleNote';
import { appendAnswerLog } from '@/lib/storage/answerLog';
import { attachAnswer } from '@/lib/storage/applications';
import { mapWithLlm } from '@/lib/autofill/mapping';
import { runInTab } from '@/lib/autofill/dispatch';
import { canSave, MAX_LEARNED_LENGTH, savedKey } from '@/lib/autofill/savedAnswers';
import { isSensitive } from '@/lib/autofill/sensitive';
import { collapseWhitespace, looksLikePosting, MAX_POSTING_LENGTH } from '@/lib/page/posting';
import { detectSource } from '@/lib/autofill/source';
import {
  addNote,
  applyMerge,
  checkLength,
  deleteAnswer,
  deleteNote,
  dismissRemembered,
  getMemory,
  learnAnswer,
  learnNote,
  MEMORY_FULL,
  MAX_NOTES,
  setMemory,
  undoRemembered,
  updateAnswer,
  updateNote,
} from '@/lib/storage/memory';
import { saveMaster } from '@/lib/storage/master';
import { getProfile } from '@/lib/storage/profile';
import { addResume, getDefaultResume, getResumePdfWire } from '@/lib/storage/resumes';
import { getSettings } from '@/lib/storage/settings';
import { keywordsForPosting } from '@/lib/match/keywords';
import { keepAlive } from '@/lib/keepAlive';
import { draftRequestKey, type DraftRequest } from '@/lib/draftRequest';
import type { Browser } from 'wxt/browser';
import type { AutofillReport, CheckItem, FilledField, Framed, KeywordsReply, Memory, MemoryNote, MemoryReply, MessageMap, MsgType, Posting, Reply } from '@/lib/types';
import { messageOf } from '@/lib/errors';

declare global {
  // Set only in e2e builds
  var applykitTest:
    | {
        runAutofill: (tabId: number, resumeId: string | null) => Promise<AutofillReport>;
        addResume: typeof addResume;
        setMemory: (memory: Memory) => Promise<void>;
        setMaster: typeof saveMaster;
        insert: (tabId: number, frameId: number, id: string, text: string) => Promise<Reply<'draft:insert'>>;
      }
    | undefined;
}

// Message types a content script may send; every other type is for extension pages only
const FROM_CONTENT: MsgType[] = ['resume:pdf', 'memory:learnAnswer', 'draft:open'];

// The stored report keeps the URL it was made on, so a later step change can tell it apart,
// and how many answers were learned from the run, so the cap survives a worker restart
type StoredReport = AutofillReport & { url: string; learned?: number };

const MAX_LEARNS_PER_RUN = 20;

function reportKey(tabId: number): string {
  return `report:${tabId}`;
}

// Every stored report write runs one after another, so a learn's read of the count is never stale
let reportQueue: Promise<unknown> = Promise.resolve();

function withReports<T>(run: () => Promise<T>): Promise<T> {
  const result = reportQueue.then(run, run);
  reportQueue = result.catch(() => undefined);
  return result;
}

async function getStoredReport(tabId: number): Promise<StoredReport | undefined> {
  const key = reportKey(tabId);
  return (await browser.storage.session.get(key))[key] as StoredReport | undefined;
}

function sourceKey(tabId: number): string {
  return `source:${tabId}`;
}

// The host the tab's main frame last committed
function hostKey(tabId: number): string {
  return `host:${tabId}`;
}

// Records the host of a committed main frame; true when the tab had another host before
async function hostChanged(tabId: number, url: string): Promise<boolean> {
  const key = hostKey(tabId);
  const host = new URL(url).host;
  const previous = (await browser.storage.session.get(key))[key] as string | undefined;
  if (previous === host) return false;
  await browser.storage.session.set({ [key]: host });
  return previous !== undefined;
}

// Stores the job board a URL names; a move to another host with no source drops the old one, the same host keeps it
async function trackSource(tabId: number, url: string, movedHost: boolean): Promise<void> {
  const detected = detectSource(url);
  if (detected !== null) await browser.storage.session.set({ [sourceKey(tabId)]: detected });
  else if (movedHost) await browser.storage.session.remove(sourceKey(tabId));
}

// A main frame commit on another host drops the source, posting and posting lock of the page before it
async function followCommit(tabId: number, url: string): Promise<void> {
  const moved = await hostChanged(tabId, url);
  if (moved) await browser.storage.session.remove([postingKey(tabId), lockKey(tabId)]);
  await trackSource(tabId, url, moved);
}

async function tabUrl(tabId: number): Promise<string | undefined> {
  try {
    return (await browser.tabs.get(tabId)).url;
  } catch {
    return undefined;
  }
}

// Removes the report when an in-page navigation moved to another path; query and hash changes keep it
function clearReportOnNewPath(tabId: number, url: string): Promise<void> {
  return withReports(async () => {
    const stored = await getStoredReport(tabId);
    if (!stored || new URL(stored.url).pathname === new URL(url).pathname) return;
    await browser.storage.session.remove([reportKey(tabId), draftsKey(tabId), draftRequestKey(tabId)]);
  });
}

function draftsKey(tabId: number): string {
  return `drafts:${tabId}`;
}

// Opens the panel for a Draft button on the page and leaves the request for the panel to act on.
// Only content scripts, which always have a tab, are let through to send this.
async function openDraft({ id }: MessageMap['draft:open'][0], sender: Browser.runtime.MessageSender): Promise<Reply<'draft:open'>> {
  const opening = browser.sidePanel.open({ windowId: sender.tab!.windowId });
  const opened = opening.then(
    () => true,
    (error: unknown) => {
      logFailure('could not open the side panel for a draft', error);
      return false;
    },
  );
  const tabId = sender.tab?.id;
  if (tabId !== undefined && sender.frameId !== undefined) {
    const request: DraftRequest = { frameId: sender.frameId, id };
    await browser.storage.session.set({ [draftRequestKey(tabId)]: request });
  }
  return { opened: await opened };
}

function postingKey(tabId: number): string {
  return `posting:${tabId}`;
}

// Set once a run has started in the tab; from then on only the owner replaces the posting, until the tab commits a page on another host
function lockKey(tabId: number): string {
  return `postingLocked:${tabId}`;
}

// Reads the tab's main frame and stores it as the posting when it looks like one, or when forced
async function capturePosting(tabId: number, force: boolean): Promise<Posting | null> {
  const isLocked = async () => (await browser.storage.session.get(lockKey(tabId)))[lockKey(tabId)] === true;
  if (!force && (await isLocked())) return null;
  const { title, text } = await sendToFrame(tabId, 0, 'page:text', {});
  // A run can start while the page is answering, so the lock is read again before storing
  if (!force && (!looksLikePosting(text) || (await isLocked()))) return null;
  const url = await tabUrl(tabId);
  if (url === undefined) return null;
  const posting: Posting = { url, title, text, at: Date.now() };
  await browser.storage.session.set({ [postingKey(tabId)]: posting });
  return posting;
}

// Stores text the owner pasted as the tab's posting
async function pastePosting(tabId: number, pasted: string): Promise<Posting> {
  const text = collapseWhitespace(pasted).slice(0, MAX_POSTING_LENGTH);
  if (text === '') throw new Error('Paste the posting text first');
  const tab = await browser.tabs.get(tabId);
  const posting: Posting = { url: tab.url ?? '', title: tab.title ?? '', text, at: Date.now() };
  await browser.storage.session.set({ [postingKey(tabId)]: posting });
  return posting;
}

// Merges the style notes when memory is full; true when there is room for one more note afterwards.
// Manual notes are never merged, so memory full of them stays full.
async function makeRoomForNote(): Promise<boolean> {
  const { notes } = await getMemory();
  if (notes.length < MAX_NOTES) return true;
  const style = notes.filter((n) => n.source === 'style');
  if (style.length < 2) return false;
  const merged = await mergeNotes(await getSettings(), style);
  if (merged === null) return false;
  await applyMerge(merged, notes);
  return notes.length - style.length + merged.length < MAX_NOTES;
}

// Asks the model what an edited draft says about the owner's style and remembers it
async function learnStyle(draft: string, edited: string): Promise<void> {
  const note = await learnStyleNote(await getSettings(), draft, edited);
  if (note === null || !(await makeRoomForNote())) return;
  await learnNote(note, 'style');
}

async function addManualNote(text: string, source: MemoryNote['source']): Promise<void> {
  checkLength(text);
  if (!(await makeRoomForNote())) throw new Error(MEMORY_FULL);
  await addNote(text, source);
}

// Fills one field with text the panel sends and, once it is in the page, records the answer in the log and on the tracked job
async function insertDraft(payload: MessageMap['draft:insert'][0]): Promise<Reply<'draft:insert'>> {
  const { tabId, frameId, id, question, text } = payload;
  const outcome = await sendToFrame(tabId, frameId, 'frame:insert', { id, text });
  if (!outcome.ok) return { ok: false, message: outcome.reason };
  const url = (await tabUrl(tabId)) ?? '';
  const at = Date.now();
  await appendAnswerLog({ question, answer: text, url, at }).catch((error: unknown) => logFailure('could not log the answer', error));
  await attachAnswer(url, { question, answer: text, at }).catch((error: unknown) => logFailure('could not attach the answer to the job', error));
  if (text !== payload.draft) {
    learnStyle(payload.draft, text).catch((error: unknown) => logFailure('could not learn a style note', error));
  }
  return { ok: true };
}

// Inserts text into a question from the tab's last run as the panel's Insert does, against the draft the panel stored for it
async function insertQuestion(tabId: number, frameId: number, id: string, text: string): Promise<Reply<'draft:insert'>> {
  const question = (await getStoredReport(tabId))?.questions.find((q) => q.frameId === frameId && q.id === id);
  if (!question) throw new Error('The last run has no such question');
  const drafts = (await browser.storage.session.get(draftsKey(tabId)))[draftsKey(tabId)] as Record<string, { draft: string }> | undefined;
  const draft = drafts?.[`${frameId}:${id}`]?.draft;
  if (draft === undefined) throw new Error('The panel has no stored draft for this question');
  return insertDraft({ tabId, frameId, id, question: question.label, text, draft });
}

// Keywords of the tab's stored posting; a missing posting or a model failure becomes a reply
async function matchKeywords(tabId: number): Promise<KeywordsReply> {
  const posting = (await browser.storage.session.get(postingKey(tabId)))[postingKey(tabId)] as Posting | undefined;
  if (!posting) return { ok: false, message: 'No posting for this page yet' };
  try {
    return { ok: true, keywords: await keywordsForPosting({ title: posting.title, text: posting.text }) };
  } catch (error) {
    if (error instanceof LlmError) return { ok: false, message: error.message, hint: error.hint };
    throw error;
  }
}

async function injectContentScript(tabId: number, frameId: number): Promise<void> {
  const files = browser.runtime.getManifest().content_scripts?.[0]?.js;
  if (!files || files.length === 0) throw new Error('The manifest has no content script to inject');
  // The manifest lists built files as plain strings, which the typed path union does not cover
  await browser.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, files: files as ScriptPublicPath[] });
}

async function runAutofill(tabId: number, resumeId: string | null): Promise<AutofillReport> {
  await browser.storage.session.set({ [lockKey(tabId)]: true });
  const [settings, profile, defaultResume] = await Promise.all([getSettings(), getProfile(), getDefaultResume()]);
  const resolvedResumeId = resumeId ?? defaultResume?.id ?? null;
  const source = (await browser.storage.session.get(sourceKey(tabId)))[sourceKey(tabId)] as string | undefined;
  const runProfile = { ...profile, jobSource: source ?? profile.jobSource };
  const startUrl = await tabUrl(tabId);
  const report = await runInTab({
    frames: async () => {
      const frames = (await browser.webNavigation.getAllFrames({ tabId })) ?? [];
      return frames.map(({ frameId, url }) => ({ frameId, url }));
    },
    prepare: (frameId) => sendToFrame(tabId, frameId, 'frame:prepare', { profile: runProfile, resumeId: resolvedResumeId, frameId }),
    followUp: (frameId) => sendToFrame(tabId, frameId, 'frame:followUp', { profile: runProfile, resumeId: resolvedResumeId }),
    apply: (frameId, results) => sendToFrame(tabId, frameId, 'frame:apply', { results }),
    inject: (frameId) => injectContentScript(tabId, frameId),
    savedAnswers: () => getMemory().then((memory) => memory.answers),
    map: (fields) => keepAlive(mapWithLlm(settings, fields, runProfile)),
    log: (message, error) => logFailure(message, error),
  });
  // A run that ends after the tab moved to another page would store a report for the wrong page
  await withReports(async () => {
    if (startUrl === undefined || (await tabUrl(tabId)) !== startUrl) return;
    const stored: StoredReport = { ...report, url: startUrl };
    await browser.storage.session.set({ [reportKey(tabId)]: stored });
  });
  return report;
}

// The run's report item for a field the model or a saved answer filled, or that was left to check; never a rule fill
function learnableItem(report: StoredReport, frameId: number, id: string): Framed<FilledField> | Framed<CheckItem> | null {
  if (id === '') return null;
  const same = (item: { frameId: number; id: string }) => item.frameId === frameId && item.id === id;
  const filled = report.filled.filter(same);
  if (filled.some((item) => item.source === 'rule')) return null;
  return filled[0] ?? report.toCheck.find(same) ?? null;
}

// Logs why a learned answer was not kept, without the answer itself
function dropLearn(reason: string): null {
  console.warn(`Applykit: learned answer dropped: ${reason}`);
  return null;
}

// Saves an answer the owner typed over a field from the last run, after re-checking it against the stored report
function handleLearn(payload: MessageMap['memory:learnAnswer'][0], sender: Browser.runtime.MessageSender): Promise<null> {
  const { frameId, id } = payload;
  const tabId = sender.tab?.id;
  if (tabId === undefined) return Promise.resolve(dropLearn('no tab'));
  if (sender.frameId !== frameId) return Promise.resolve(dropLearn("frame id is not the sender's"));
  return withReports(async () => {
    const report = await getStoredReport(tabId);
    if (!report) return dropLearn('no report for this tab');
    const item = learnableItem(report, frameId, id);
    if (!item?.kind) return dropLearn('field is not one the last run may learn');
    const field = { id, kind: item.kind, label: item.label, section: item.section };
    const answer = payload.answer.trim();
    if (answer === '' || answer.length > MAX_LEARNED_LENGTH) return dropLearn('answer is empty or too long');
    if (!canSave(field) || isSensitive({ ...field, value: answer })) return dropLearn('field or answer may not be saved');
    const learned = report.learned ?? 0;
    if (learned >= MAX_LEARNS_PER_RUN) return dropLearn(`${MAX_LEARNS_PER_RUN} answers already learned in this run`);
    const updated: StoredReport = { ...report, learned: learned + 1 };
    await browser.storage.session.set({ [reportKey(tabId)]: updated });
    const key = savedKey(item.label, item.section);
    await learnAnswer({ question: item.label, section: item.section, key, answer }, `Remembered: ${item.label}: ${answer}`);
    return null;
  });
}

function logFailure(context: string, error: unknown): void {
  console.error(`Applykit: ${context}`, error instanceof LlmError ? error.message : error);
}

// Logs a handler failure, then rethrows so listen() replies with the error
async function logged<T>(context: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    logFailure(context, error);
    throw error;
  }
}

// Runs a memory write and turns a rejection into a reply the panel can show
async function memoryWrite(write: () => Promise<unknown>): Promise<MemoryReply> {
  try {
    await write();
    return { ok: true };
  } catch (error) {
    return { ok: false, message: messageOf(error) };
  }
}

const inFlight = new Map<number, Promise<AutofillReport>>();

// A second run on a tab that is already running shares the first run
function runAutofillOnce(tabId: number, resumeId: string | null): Promise<AutofillReport> {
  const running = inFlight.get(tabId);
  if (running) return running;
  const run = runAutofill(tabId, resumeId).finally(() => inFlight.delete(tabId));
  inFlight.set(tabId, run);
  return run;
}

export default defineBackground(() => {
  browser.storage.local
    .setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
    .catch((error: unknown) => logFailure('could not restrict storage to trusted contexts', error));
  browser.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error: unknown) => logFailure('could not set the side panel to open from the toolbar', error));

  listen(
    {
      'llm:test': async () => keepAlive(testConnection(await getSettings())),
      'profile:importTex': async ({ tex }) => {
        try {
          return { ok: true, profile: await keepAlive(importProfileFromTex(await getSettings(), tex)) };
        } catch (error) {
          return { ok: false, message: messageOf(error) };
        }
      },
      'memory:addNote': ({ text, source }) => memoryWrite(() => addManualNote(text, source)),
      'memory:updateNote': ({ id, text }) => memoryWrite(() => updateNote(id, text)),
      'memory:deleteNote': ({ id }) => memoryWrite(() => deleteNote(id)),
      'memory:saveAnswer': ({ id, answer }) => memoryWrite(() => updateAnswer(id, answer)),
      'memory:deleteAnswer': ({ id }) => memoryWrite(() => deleteAnswer(id)),
      'memory:learnAnswer': (payload, sender) => logged('memory:learnAnswer failed', () => handleLearn(payload, sender)),
      'memory:undo': ({ undoId }) =>
        logged('memory:undo failed', async () => {
          await undoRemembered(undoId);
          return null;
        }),
      'memory:dismiss': ({ undoId }) =>
        logged('memory:dismiss failed', async () => {
          await dismissRemembered(undoId);
          return null;
        }),
      'resume:pdf': ({ resumeId }) => logged('resume:pdf failed', () => getResumePdfWire(resumeId)),
      'posting:capture': ({ tabId, force }) => logged('posting:capture failed', () => capturePosting(tabId, force)),
      'posting:paste': ({ tabId, text }) => pastePosting(tabId, text),
      'draft:make': ({ tabId, question, maxLength, note }) =>
        logged('draft:make failed', async () => {
          const stored = (await browser.storage.session.get(postingKey(tabId)))[postingKey(tabId)] as Posting | undefined;
          const posting = stored ? { title: stored.title, text: stored.text } : null;
          return makeDraft({ question, maxLength, note, posting });
        }),
      'match:keywords': ({ tabId }) => logged('match:keywords failed', () => matchKeywords(tabId)),
      'draft:open': (payload, sender) => openDraft(payload, sender),
      'draft:insert': (payload) => logged('draft:insert failed', () => insertDraft(payload)),
      'autofill:run': ({ tabId, resumeId }) => logged('autofill:run failed', () => runAutofillOnce(tabId, resumeId)),
      'autofill:show': ({ tabId, frameId, id }) =>
        logged('autofill:show failed', async () => {
          await sendToFrame(tabId, frameId, 'frame:show', { id });
          return null;
        }),
    },
    { fromContent: FROM_CONTENT },
  );

  browser.commands.onCommand.addListener((command, tab) => {
    if (command !== 'autofill' || tab?.id === undefined) return;
    // The side panel must open synchronously to keep the user gesture
    browser.sidePanel.open({ windowId: tab.windowId }).catch((error: unknown) => logFailure('could not open the side panel', error));
    runAutofillOnce(tab.id, null).catch((error: unknown) => logFailure('autofill failed', error));
  });

  browser.webNavigation.onCommitted.addListener((details) => {
    if (details.frameId !== 0) return;
    withReports(() =>
      browser.storage.session.remove([reportKey(details.tabId), draftsKey(details.tabId), draftRequestKey(details.tabId)]),
    ).catch((error: unknown) =>
      logFailure('could not clear the report', error),
    );
    followCommit(details.tabId, details.url).catch((error: unknown) => logFailure('could not follow the navigation', error));
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    browser.storage.session
      .remove([sourceKey(tabId), hostKey(tabId), postingKey(tabId), lockKey(tabId), draftsKey(tabId), draftRequestKey(tabId)])
      .catch((error: unknown) => logFailure('could not clear the tab state', error));
  });

  // Single-page forms can change step with history.pushState, which onCommitted does not see
  browser.webNavigation.onHistoryStateUpdated.addListener((details) => {
    if (details.frameId !== 0) return;
    // A history update stays on the same origin, so the host never changes here
    trackSource(details.tabId, details.url, false).catch((error: unknown) => logFailure('could not track the job source', error));
    return clearReportOnNewPath(details.tabId, details.url).catch((error: unknown) => logFailure('could not clear the report', error));
  });

  if (import.meta.env.MODE === 'e2e') {
    globalThis.applykitTest = { runAutofill, addResume, setMemory, setMaster: saveMaster, insert: insertQuestion };
  }
});
