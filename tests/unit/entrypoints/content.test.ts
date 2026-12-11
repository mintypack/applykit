import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { browser } from 'wxt/browser';
import content from '../../../src/entrypoints/content';
import { removeDraftButtons, showDraftButtons } from '../../../src/lib/autofill/draftButtons';
import { applyMapping, isChatWidgetFrame, prepareFrame } from '../../../src/lib/autofill/frame';
import { EMPTY_PROFILE } from '../../../src/lib/storage/profile';

vi.mock('../../../src/lib/autofill/draftButtons', () => ({ removeDraftButtons: vi.fn(), showDraftButtons: vi.fn(() => []) }));
vi.mock('../../../src/lib/autofill/frame', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/lib/autofill/frame')>()),
  prepareFrame: vi.fn(async () => ({ report: { filled: [], toCheck: [], questions: [] }, pending: [] })),
  applyMapping: vi.fn(),
  isChatWidgetFrame: vi.fn(() => false),
}));

type Listener = (message: unknown, sender: unknown, sendResponse: (r: unknown) => void) => boolean | undefined;

describe('content script', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
  });

  it("the content script's listen checks no sender", async () => {
    const spy = vi.spyOn(browser.runtime.onMessage, 'addListener');
    content.main({} as never);
    const listener = spy.mock.calls[0]?.[0] as unknown as Listener;
    const sendResponse = vi.fn();
    // A sender that would count as a content script in the background check
    const pageSender = { id: browser.runtime.id, url: 'https://jobs.example.com/apply', tab: { id: 3 } };
    expect(listener({ type: 'frame:show', id: 'af-1' }, pageSender, sendResponse)).toBe(true);
    await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith(null));
  });

  it('a chat widget child frame is skipped without preparing', async () => {
    vi.mocked(prepareFrame).mockClear();
    vi.mocked(isChatWidgetFrame).mockReturnValue(true);
    const topSpy = vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window & typeof globalThis);
    try {
      const spy = vi.spyOn(browser.runtime.onMessage, 'addListener');
      content.main({} as never);
      const listener = spy.mock.calls[0]?.[0] as unknown as Listener;
      const sendResponse = vi.fn();
      listener({ type: 'frame:prepare', profile: EMPTY_PROFILE, resumeId: null, frameId: 4 }, {}, sendResponse);
      await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith(null));
      expect(prepareFrame).not.toHaveBeenCalled();
    } finally {
      topSpy.mockRestore();
      vi.mocked(isChatWidgetFrame).mockReturnValue(false);
    }
  });

  it('Draft buttons go up after apply and come down at the next prepare', async () => {
    const question = { id: 'af-9', label: 'Why this role?', maxLength: null };
    vi.mocked(applyMapping).mockResolvedValue({ filled: [], toCheck: [], questions: [question] });
    const spy = vi.spyOn(browser.runtime.onMessage, 'addListener');
    content.main({} as never);
    const listener = spy.mock.calls[0]?.[0] as unknown as Listener;
    const ask = async (message: object) => {
      const sendResponse = vi.fn();
      listener(message, {}, sendResponse);
      await vi.waitFor(() => expect(sendResponse).toHaveBeenCalled());
      return sendResponse.mock.calls[0]?.[0];
    };

    await ask({ type: 'frame:apply', results: [{ id: 'af-9', outcome: 'question' }] });
    expect(showDraftButtons).toHaveBeenCalledExactlyOnceWith([question]);
    expect(removeDraftButtons).not.toHaveBeenCalled();

    await ask({ type: 'frame:prepare', profile: EMPTY_PROFILE, resumeId: null, frameId: 0 });
    expect(removeDraftButtons).toHaveBeenCalledOnce();
    expect(vi.mocked(removeDraftButtons).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(prepareFrame).mock.invocationCallOrder[0]!);
  });
});
