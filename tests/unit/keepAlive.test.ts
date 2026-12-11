import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { browser, type Browser } from 'wxt/browser';
import { keepAlive } from '../../src/lib/keepAlive';

describe('keepAlive', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keepAlive pings until the work settles and then stops', async () => {
    const ping = vi.fn(async () => ({ os: 'linux', arch: 'x86-64' }) as Browser.runtime.PlatformInfo);
    browser.runtime.getPlatformInfo = ping;
    let finish: (value: string) => void = () => undefined;
    const work = new Promise<string>((resolve) => {
      finish = resolve;
    });

    const kept = keepAlive(work);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(ping).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ping).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(ping).toHaveBeenCalledTimes(3);

    finish('done');
    await expect(kept).resolves.toBe('done');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ping).toHaveBeenCalledTimes(3);
  });

  it('stops pinging when the work fails and passes the error on', async () => {
    const ping = vi.fn(async () => ({ os: 'linux', arch: 'x86-64' }) as Browser.runtime.PlatformInfo);
    browser.runtime.getPlatformInfo = ping;
    const kept = keepAlive(Promise.reject(new Error('model down')));
    await expect(kept).rejects.toThrow('model down');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ping).not.toHaveBeenCalled();
  });
});
