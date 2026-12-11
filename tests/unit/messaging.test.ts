import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { browser } from 'wxt/browser';
import { listen, send } from '../../src/lib/messaging';

type Listener = (message: unknown, sender: unknown, sendResponse: (r: unknown) => void) => boolean | undefined;

describe('messaging', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
  });

  it('listen replies through sendResponse', async () => {
    const spy = vi.spyOn(browser.runtime.onMessage, 'addListener');
    listen({ 'frame:show': async () => null, 'llm:test': async () => ({ ok: true, model: 'm' }) });
    const listener = spy.mock.calls[0]?.[0] as unknown as Listener;
    const sendResponse = vi.fn();
    const handled = listener({ type: 'llm:test' }, {}, sendResponse);
    expect(handled).toBe(true);
    await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({ ok: true, model: 'm' }));
  });

  it('unhandled types return false', () => {
    const spy = vi.spyOn(browser.runtime.onMessage, 'addListener');
    listen({ 'frame:show': async () => null });
    const listener = spy.mock.calls[0]?.[0] as unknown as Listener;
    const sendResponse = vi.fn();
    expect(listener({ type: 'llm:test' }, {}, sendResponse)).toBe(false);
    expect(sendResponse).not.toHaveBeenCalled();
  });

  it('handler errors reach the sender', async () => {
    const spy = vi.spyOn(browser.runtime.onMessage, 'addListener');
    listen({
      'llm:test': async () => {
        throw new Error('boom');
      },
    });
    const listener = spy.mock.calls[0]?.[0] as unknown as Listener;
    const sendResponse = vi.fn();
    listener({ type: 'llm:test' }, {}, sendResponse);
    await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({ __error: 'boom' }));
  });

  it('send rethrows error replies and passes null through', async () => {
    const sendMessage = vi.spyOn(browser.runtime, 'sendMessage') as unknown as MockInstance<(m: unknown) => Promise<unknown>>;
    sendMessage.mockResolvedValueOnce({ __error: 'bad' });
    await expect(send('llm:test', {})).rejects.toThrow('bad');
    sendMessage.mockResolvedValueOnce(null);
    await expect(send('resume:pdf', { resumeId: 'r' })).resolves.toBeNull();
  });
});
