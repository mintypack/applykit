import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { browser } from 'wxt/browser';
import content from '../../../src/entrypoints/content';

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
});
