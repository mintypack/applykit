import { importProfileFromTex } from '@/lib/profile/importTex';
import { listen, sendToFrame } from '@/lib/messaging';
import { LlmError, testConnection } from '@/lib/llm/client';
import { mapWithLlm } from '@/lib/autofill/mapping';
import { runInTab } from '@/lib/autofill/dispatch';
import { getProfile } from '@/lib/storage/profile';
import { addResume, getDefaultResume, getResumePdfWire } from '@/lib/storage/resumes';
import { getSettings } from '@/lib/storage/settings';
import type { AutofillReport } from '@/lib/types';

declare global {
  // Set only in e2e builds
  var applykitTest:
    | {
        runAutofill: (tabId: number, resumeId: string | null) => Promise<AutofillReport>;
        addResume: typeof addResume;
      }
    | undefined;
}

function reportKey(tabId: number): string {
  return `report:${tabId}`;
}

async function injectContentScript(tabId: number, frameId: number): Promise<void> {
  const files = browser.runtime.getManifest().content_scripts?.[0]?.js;
  if (!files || files.length === 0) throw new Error('The manifest has no content script to inject');
  // The manifest lists built files as plain strings, which the typed path union does not cover
  await browser.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, files: files as ScriptPublicPath[] });
}

async function runAutofill(tabId: number, resumeId: string | null): Promise<AutofillReport> {
  const [settings, profile, defaultResume] = await Promise.all([getSettings(), getProfile(), getDefaultResume()]);
  const resolvedResumeId = resumeId ?? defaultResume?.id ?? null;
  const report = await runInTab(tabId, resolvedResumeId, {
    frames: async () => {
      const frames = (await browser.webNavigation.getAllFrames({ tabId })) ?? [];
      return frames.map(({ frameId, url }) => ({ frameId, url }));
    },
    prepare: (frameId) => sendToFrame(tabId, frameId, 'frame:prepare', { profile, resumeId: resolvedResumeId }),
    apply: (frameId, results) => sendToFrame(tabId, frameId, 'frame:apply', { results }),
    inject: (frameId) => injectContentScript(tabId, frameId),
    map: (fields) => mapWithLlm(settings, fields, profile),
  });
  await browser.storage.session.set({ [reportKey(tabId)]: report });
  return report;
}

function logFailure(context: string, error: unknown): void {
  console.error(`Applykit: ${context}`, error instanceof LlmError ? error.message : error);
}

export default defineBackground(() => {
  void browser.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

  listen({
    'llm:test': async () => testConnection(await getSettings()),
    'profile:importTex': async ({ tex }) => {
      try {
        return { ok: true, profile: await importProfileFromTex(await getSettings(), tex) };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
    },
    'resume:pdf': ({ resumeId }) => getResumePdfWire(resumeId),
    'autofill:run': ({ tabId, resumeId }) => runAutofill(tabId, resumeId),
    'autofill:show': async ({ tabId, frameId, id }) => {
      await sendToFrame(tabId, frameId, 'frame:show', { id });
      return null;
    },
  });

  browser.commands.onCommand.addListener((command, tab) => {
    if (command !== 'autofill' || tab?.id === undefined) return;
    // The side panel must open synchronously to keep the user gesture
    browser.sidePanel.open({ windowId: tab.windowId }).catch((error: unknown) => logFailure('could not open the side panel', error));
    runAutofill(tab.id, null).catch((error: unknown) => logFailure('autofill failed', error));
  });

  if (import.meta.env.MODE === 'e2e') {
    globalThis.applykitTest = { runAutofill, addResume };
  }
});
