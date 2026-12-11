import { send } from '../messaging';
import type { QuestionItem } from '../types';
import { DRAFT_HOST_ATTR } from './draftHost';
import { ACCENT, fieldElements } from './frame';

const LABEL = 'Draft';
const NOT_OPENED = 'Open Applykit to see the draft';
const NOT_OPENED_MS = 3000;
const HOST_STYLE = 'all: initial !important; display: inline-block !important';
const BUTTON_CSS = `
button {
  all: initial;
  display: inline-block;
  margin: 4px 0;
  padding: 2px 8px;
  background: transparent;
  color: ${ACCENT};
  font: 500 12px/1.4 system-ui, sans-serif;
  cursor: pointer;
}
button:hover { text-decoration: underline; }
button:focus-visible { outline: 2px solid ${ACCENT}; outline-offset: 1px; }
`;

let hosts: HTMLElement[] = [];

function makeButton(id: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = LABEL;
  let timer: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener('click', (event) => {
    if (!event.isTrusted) return;
    event.preventDefault();
    event.stopPropagation();
    send('draft:open', { id })
      .then(({ opened }) => {
        if (opened) return;
        clearTimeout(timer);
        button.textContent = NOT_OPENED;
        timer = setTimeout(() => {
          button.textContent = LABEL;
        }, NOT_OPENED_MS);
      })
      .catch((error: unknown) => console.error('Applykit: could not open the draft', error));
  });
  return button;
}

// Removes every Draft button the last run placed
export function removeDraftButtons(): void {
  hosts.forEach((host) => host.remove());
  hosts = [];
}

// Places a Draft button after each question's textarea, replacing the buttons of the last run
export function showDraftButtons(questions: QuestionItem[]): HTMLButtonElement[] {
  removeDraftButtons();
  const buttons: HTMLButtonElement[] = [];
  for (const question of questions) {
    const textarea = fieldElements(question.id)[0];
    if (!(textarea instanceof HTMLTextAreaElement)) continue;
    const next = textarea.nextElementSibling;
    if (next instanceof HTMLElement && next.hasAttribute(DRAFT_HOST_ATTR)) {
      // A host from this run means a repeated question; any other was left by an earlier content script
      if (hosts.includes(next)) continue;
      next.remove();
    }
    const host = document.createElement('span');
    host.setAttribute(DRAFT_HOST_ATTR, '');
    host.setAttribute('style', HOST_STYLE);
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = BUTTON_CSS;
    const button = makeButton(question.id);
    root.append(style, button);
    textarea.after(host);
    hosts.push(host);
    buttons.push(button);
  }
  return buttons;
}
