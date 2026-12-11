// Capture the current page as a sanitized test fixture.
// Paste into the page's DevTools console (or run through a browser automation tool),
// then call captureForm(options) to get the markup, or downloadCapture(fileName, options) to save it.
//
// options.renames: [pattern, replacement] pairs applied to the final markup, for example
//   [[/Little Caesars/gi, 'Acme Pizza'], [/Ilitch/gi, 'Acme'], [/R\d{4,}/g, 'R0000']]
// options.keepPills: keep multiselect pills (their text is a public option, never a typed answer)

/* eslint-disable */
function captureForm(options = {}) {
  const renames = options.renames ?? [];
  const KEEP = new Set([
    'id', 'for', 'name', 'type', 'role', 'placeholder', 'maxlength', 'required', 'disabled',
    'readonly', 'hidden', 'title', 'autocomplete', 'tabindex',
    'data-automation-id', 'data-uxi-widget-type', 'data-fkit-id',
  ]);
  const EMAIL_G = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  const HAS_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
  const fileNames = [...document.querySelectorAll('[data-automation-id="file-upload-item-name"]')]
    .map((e) => e.textContent.trim())
    .filter(Boolean);

  // Clone first, then record which live elements are hidden, since stylesheets are dropped
  const root = document.body.cloneNode(true);
  const live = [...document.body.querySelectorAll('*')];
  const copies = [...root.querySelectorAll('*')];
  const hidden = new Set();
  live.forEach((el, i) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') hidden.add(copies[i]);
  });

  root.querySelectorAll('script,style,link,svg,iframe,noscript,img,video,canvas,meta,template,input[type="hidden"]').forEach((el) => el.remove());
  root.querySelectorAll('header,[data-automation-id="header"],[data-automation-id="utilityMenuButton"],[data-automation-id="accountSettingsButton"]').forEach((el) => el.remove());
  if (!options.keepPills) root.querySelectorAll('[data-automation-id="selectedItem"],[id^="pill-"]').forEach((el) => el.remove());
  root.querySelectorAll('[data-automation-id="promptAriaInstruction"]').forEach((el) => { el.textContent = ''; });

  // Reset every dropdown button to its empty state so no chosen answer survives
  for (const button of root.querySelectorAll('button[aria-haspopup="listbox"]')) {
    const container = button.closest('[data-automation-id^="formField-"]');
    const label = (container?.querySelector('label')?.textContent ?? '').replace(/\*/g, '').trim();
    const required = /Required$/.test(button.getAttribute('aria-label') ?? '');
    button.textContent = 'Select One';
    button.setAttribute('aria-label', (label + ' Select One' + (required ? ' Required' : '')).trim());
  }
  root.querySelectorAll('[aria-checked="true"]').forEach((el) => el.setAttribute('aria-checked', 'false'));
  root.querySelectorAll('[aria-selected="true"]').forEach((el) => el.setAttribute('aria-selected', 'false'));

  // Drop comments, replace emails, and shorten long legal text
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT | NodeFilter.SHOW_TEXT);
  const comments = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeType === Node.COMMENT_NODE) comments.push(node);
    else if (HAS_EMAIL.test(node.textContent)) node.textContent = node.textContent.replace(EMAIL_G, 'applicant@example.com');
    else if (node.textContent.length >= 200) node.textContent = 'Long text removed.';
  }
  comments.forEach((c) => c.remove());

  for (const el of root.querySelectorAll('*')) {
    for (const attr of [...el.attributes]) {
      const name = attr.name;
      if (name === 'style' || name === 'aria-activedescendant' || name === 'aria-valuetext' || name === 'aria-valuenow' || name === 'value') el.removeAttribute(name);
      else if (!KEEP.has(name) && !name.startsWith('aria-')) el.removeAttribute(name);
      else if (HAS_EMAIL.test(attr.value)) el.setAttribute(name, attr.value.replace(EMAIL_G, 'applicant@example.com'));
    }
    if (hidden.has(el)) el.setAttribute('style', 'display:none');
    if (el.tagName === 'TEXTAREA') el.textContent = '';
    if (el.tagName === 'OPTION') el.removeAttribute('selected');
  }

  let html = '<!doctype html>\n<!-- source: Workday apply flow, captured ' + new Date().toISOString().slice(0, 10) + ' -->\n<html><body>\n' + root.innerHTML + '\n</body></html>\n';
  for (const name of fileNames) {
    html = html.split(name).join('resume.pdf');
    const stem = name.replace(/\.[a-z0-9]+$/i, '');
    if (stem.length > 3) html = html.split(stem).join('resume');
  }
  for (const [pattern, replacement] of renames) html = html.replace(pattern, replacement);
  return html;
}

function downloadCapture(fileName, options = {}) {
  const html = captureForm(options);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  return { fileName, bytes: html.length };
}
