import { listen, send } from '../lib/messaging';
import { extractPostingText } from '../lib/page/posting';
import { applyMapping, isChatWidgetFrame, prepareFrame, showField } from '../lib/autofill/frame';
import { insertIntoField } from '../lib/autofill/insert';
import { removeDraftButtons, showDraftButtons } from '../lib/autofill/draftButtons';

const MIN_FRAME_SIZE = 50;

// This frame's id in its tab, as the background last sent it; learned answers carry it
let frameId: number | null = null;

// Sends a correction the owner made to the background, which decides whether to keep it
function learnAnswer(id: string, answer: string): void {
  if (frameId === null) return;
  send('memory:learnAnswer', { frameId, id, answer }).catch((error: unknown) => console.error('Applykit: could not send a learned answer', error));
}

function isTinyChildFrame(): boolean {
  return window !== window.top && (window.innerWidth < MIN_FRAME_SIZE || window.innerHeight < MIN_FRAME_SIZE);
}

export default defineContentScript({
  matches: ['<all_urls>'],
  allFrames: true,
  runAt: 'document_idle',
  main() {
    listen({
      'frame:prepare': async ({ profile, resumeId, frameId: id }) => {
        frameId = id;
        removeDraftButtons();
        if (isTinyChildFrame() || (window !== window.top && isChatWidgetFrame())) return null;
        return prepareFrame({ profile, resumeId, getResume: (id) => send('resume:pdf', { resumeId: id }) });
      },
      'frame:apply': async ({ results }) => {
        const report = await applyMapping(results, learnAnswer);
        showDraftButtons(report.questions);
        return report;
      },
      'page:text': async () => extractPostingText(document),
      'frame:insert': ({ id, text }) => insertIntoField(id, text),
      'frame:show': async ({ id }) => {
        showField(id);
        return null;
      },
    });
  },
});
