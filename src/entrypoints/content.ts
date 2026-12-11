import { listen, send } from '../lib/messaging';
import { applyMapping, prepareFrame, showField } from '../lib/autofill/frame';

const MIN_FRAME_SIZE = 50;

// This frame's id in its tab, as the background last sent it; learned answers will carry it
// eslint-disable-next-line @typescript-eslint/no-unused-vars
let frameId: number | null = null;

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
        if (isTinyChildFrame()) return null;
        return prepareFrame({ profile, resumeId, getResume: (id) => send('resume:pdf', { resumeId: id }) });
      },
      'frame:apply': ({ results }) => applyMapping(results),
      'frame:show': async ({ id }) => {
        showField(id);
        return null;
      },
    });
  },
});
