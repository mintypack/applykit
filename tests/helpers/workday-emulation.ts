// Swaps captured Workday states into a page, following tests/fixtures/forms/workday-notes.md.
// Self-contained (no imports, nothing from module scope) so it can be passed to page.addInitScript.
// Every handler reads the page's current state, and a document takes it once, so installing it twice on one document changes nothing.
export function emulateWorkday(doc: Document, captures: Record<string, string>): void {
  const marked = doc as Document & { workdayEmulated?: boolean };
  if (marked.workdayEmulated) return;
  marked.workdayEmulated = true;

  const OPEN_CAPTURES = [
    'workday-source-open.html',
    'workday-state-open.html',
    'workday-degree-open.html',
    'workday-gender-open.html',
    'workday-yesno-open.html',
  ];
  const ROW_SECTIONS = ['Work-Experience-section', 'Education-section'];
  const WEBSITES_SECTION = '[aria-labelledby="Websites-section"]';
  const RESULTS_SELECTOR = '[data-automation-id="responsiveMonikerPrompt"]';
  const PICKER_SELECTOR = '[data-uxi-widget-type="multiselect"]';
  const FIELD_OF_STUDY_PICK = 'Computer and Information Science';

  function parse(name: string): Document | null {
    const html = captures[name];
    return html === undefined ? null : new DOMParser().parseFromString(html, 'text/html');
  }

  function fieldKey(el: Element): string | null {
    return el.closest('[data-automation-id^="formField-"]')?.getAttribute('data-automation-id') ?? null;
  }

  // The list captured open for each trigger, keyed by the trigger's formField name
  const openLists = new Map<string, Element>();
  for (const name of OPEN_CAPTURES) {
    const capture = parse(name);
    const trigger = capture?.querySelector('button[aria-haspopup="listbox"][aria-expanded="true"]');
    const key = trigger ? fieldKey(trigger) : null;
    const list = trigger ? capture?.getElementById(trigger.getAttribute('aria-controls') ?? '') : null;
    if (key && list) openLists.set(key, list);
  }

  const schoolResults = Array.from(parse('workday-school-search.html')?.querySelectorAll(RESULTS_SELECTOR) ?? []).find((prompt) =>
    prompt.querySelector('[role="option"]'),
  );

  // The holder of a chosen value's pill, as captured in workday-phonecode-pill.html
  const pillHolder = parse('workday-phonecode-pill.html')?.querySelector('[data-automation-id="selectedItemList"]')?.parentElement ?? null;
  let pills = 0;

  // The empty row each section shows after its first Add, keyed by the section's heading id
  const emptyRows = new Map<string, Element>();
  const rowsCapture = parse('workday-experience-rows.html');
  for (const section of ROW_SECTIONS) {
    const row = rowsCapture?.querySelector(`[aria-labelledby="${section}"] [role="group"]`);
    if (row) emptyRows.set(section, row);
  }

  // The Websites panel captured in workday-websites.html
  const websitePanel = parse('workday-websites.html')?.querySelector(`${WEBSITES_SECTION} [role="group"]`) ?? null;

  // "A synthetic .click() on that add-button added a Websites 2 panel with a new formField-url input": an empty panel numbered after the last
  function addWebsite(section: Element, add: Element): void {
    const holder = Array.from(section.children).find((child) => child.contains(add));
    if (!websitePanel || !holder) return;
    const number = section.querySelectorAll('[role="group"]').length + 1;
    const panel = doc.importNode(websitePanel, true);
    const heading = panel.querySelector('h5');
    const input = panel.querySelector('input');
    if (!heading || !input) return;
    heading.id = `Websites-${number}-panel`;
    heading.textContent = `Websites ${number}`;
    panel.setAttribute('aria-labelledby', heading.id);
    input.id = `webAddress-emulated-${number}--url`;
    panel.querySelector('label')?.setAttribute('for', input.id);
    section.insertBefore(panel, holder);
  }

  function isResults(el: Element): boolean {
    return el.matches(RESULTS_SELECTOR) && !!el.querySelector('[role="option"]');
  }

  // "A chosen value shows as a pill" beside the search input of its picker, and the search input is cleared
  function commitPill(input: Element, value: string): void {
    if (!pillHolder) return;
    const holder = doc.importNode(pillHolder, true);
    const pill = holder.querySelector('[id^="pill-"]');
    pills += 1;
    pill?.setAttribute('id', `pill-emulated-${pills}`);
    pill?.setAttribute('aria-label', `${value}, press delete to clear value.`);
    const text = holder.querySelector('[data-automation-id="promptOption"]');
    if (text) text.textContent = value;
    input.parentElement?.after(holder);
    if (input instanceof HTMLInputElement) input.value = '';
  }

  function closeAll(): void {
    for (const trigger of Array.from(doc.querySelectorAll('button[aria-haspopup="listbox"][aria-expanded="true"]'))) {
      doc.getElementById(trigger.getAttribute('aria-controls') ?? '')?.remove();
      trigger.removeAttribute('aria-expanded');
      trigger.removeAttribute('aria-controls');
    }
    Array.from(doc.querySelectorAll(RESULTS_SELECTOR)).filter(isResults).forEach((results) => results.remove());
  }

  doc.addEventListener(
    'click',
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;

      // "A click on the button opens a ul[role="listbox"] of li[role="option"]." Only triggers with an open capture open.
      const trigger = target.closest('button[aria-haspopup="listbox"]');
      if (trigger) {
        const key = fieldKey(trigger);
        const list = key ? openLists.get(key) : undefined;
        if (!list || trigger.getAttribute('aria-expanded') === 'true') return;
        const shown = doc.importNode(list, true);
        doc.body.append(shown);
        trigger.setAttribute('aria-expanded', 'true');
        trigger.setAttribute('aria-controls', shown.id);
        return;
      }

      // "A pointerdown, mousedown, mouseup, click sequence on the row committed nothing and left the list open. The same sequence on the
      // row's promptLeafNode committed it: the pill appeared and the list closed." The pill goes to the focused search input's picker.
      const leaf = target.closest('[data-automation-id="promptLeafNode"]');
      const searching = doc.activeElement instanceof HTMLInputElement && doc.activeElement.closest(PICKER_SELECTOR) ? doc.activeElement : null;
      if (leaf && leaf.closest(RESULTS_SELECTOR) && searching) {
        commitPill(searching, (leaf.textContent ?? '').replace(/\s+/g, ' ').trim());
        closeAll();
        return;
      }

      const add = target.closest('[data-automation-id="add-button"]');
      const websites = add?.closest(WEBSITES_SECTION);
      if (add && websites) {
        addWebsite(websites, add);
        return;
      }

      // "A synthetic .click() on Add added a row." No second row is captured, so a section with a row gets nothing.
      const section = add?.closest(ROW_SECTIONS.map((id) => `[aria-labelledby="${id}"]`).join(', '));
      if (!add || !section || section.querySelector('[role="group"]')) return;
      const row = emptyRows.get(section.getAttribute('aria-labelledby') ?? '');
      const holder = Array.from(section.children).find((child) => child.contains(add));
      if (row && holder) section.insertBefore(doc.importNode(row, true), holder);
    },
    true,
  );

  // "React's onBlur listens to focusout, which a plain Event('blur') never triggers": a date part saves its value on focusout, shown as data-saved
  doc.addEventListener(
    'focusout',
    (event) => {
      const target = event.target;
      if (target instanceof HTMLInputElement && target.matches('[data-automation-id^="dateSection"][data-automation-id$="-input"]')) {
        target.setAttribute('data-saved', target.value);
      }
    },
    true,
  );

  doc.addEventListener(
    'keydown',
    (event) => {
      const target = event.target;
      if (!(target instanceof Element) || !(event instanceof KeyboardEvent)) return;

      // "Escape on the focused button closed the open list." and "Escape closed the result list."
      if (event.key === 'Escape') {
        closeAll();
        return;
      }

      // "Typing alone shows nothing. Enter in that input runs the search." The captured results show whatever was typed.
      // "A synthetic keydown with only key 'Enter' did not run the search": only keyCode 13 on the focused input does.
      const search = target instanceof HTMLInputElement && doc.activeElement === target ? fieldKey(target) : null;
      if (event.keyCode !== 13 || !search) return;
      // "The search "Computer Science" with the same synthetic Enter showed no result list. Workday committed the pill
      // "Computer and Information Science" straight away." Here every Field of Study search does that.
      if (search === 'formField-fieldOfStudy') {
        commitPill(target, FIELD_OF_STUDY_PICK);
        return;
      }
      if (search !== 'formField-school' || !schoolResults) return;
      if (Array.from(doc.querySelectorAll(RESULTS_SELECTOR)).some(isResults)) return;
      doc.body.append(doc.importNode(schoolResults, true));
    },
    true,
  );
}

// Script text for page.addInitScript that installs the emulation in every new document of a page.
// The function travels as source text, so it must not use anything from module scope.
export function emulationScript(captures: Record<string, string>): string {
  return `(${emulateWorkday.toString()})(document, ${JSON.stringify(captures)});`;
}
