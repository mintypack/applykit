import { browser } from 'wxt/browser';

const PING_MS = 20_000;

// Calls an extension API every 20 s while the work runs, so Chrome does not stop the idle service worker
export async function keepAlive<T>(work: Promise<T>): Promise<T> {
  const timer = setInterval(() => {
    browser.runtime.getPlatformInfo().catch(() => undefined);
  }, PING_MS);
  try {
    return await work;
  } finally {
    clearInterval(timer);
  }
}
