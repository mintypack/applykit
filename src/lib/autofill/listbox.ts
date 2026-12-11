// Every element named in aria-controls or aria-owns, which may each hold several space-separated ids
export function listboxesOf(el: Element): Element[] {
  const ids = [el.getAttribute('aria-controls'), el.getAttribute('aria-owns')].flatMap((value) => (value ?? '').split(/\s+/).filter(Boolean));
  const root = el.getRootNode() as Document | ShadowRoot;
  const found: Element[] = [];
  for (const id of ids) {
    const listbox = root.querySelector(`[id="${id.replace(/["\\]/g, '\\$&')}"]`) ?? el.ownerDocument.getElementById(id);
    if (listbox && !found.includes(listbox)) found.push(listbox);
  }
  return found;
}
