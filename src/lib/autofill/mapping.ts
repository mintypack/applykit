import { chatJson, type ChatMessage } from '../llm/client';
import { withMemory } from '../llm/memoryPrompt';
import { getMemory } from '../storage/memory';
import { currentJob, getProfileBoolean, getProfileList, getProfileValue } from '../storage/profile';
import { otherCountrySpellings, otherStateSpellings, plainName } from './states';
import type { FillValue, MappingResult, Profile, ScannedField, Settings } from '../types';

const BOOLEAN_PATHS = new Set(['workAuth.authorizedUS', 'workAuth.needsSponsorshipNow', 'workAuth.needsSponsorshipEver']);
// Arrays of objects are sent as context but cannot be fill paths
const OPTION_KINDS = new Set(['select', 'radio', 'combobox']);
const OBJECT_LIST_PATHS = new Set(['work', 'education']);
// Answers taken from the latest education entry
const EDUCATION_PATHS = ['school', 'degree', 'fieldOfStudy', 'graduationYear'];
// Longer option lists are counted, not listed, in the prompt
const MAX_PROMPT_OPTIONS = 40;

const SYSTEM_PROMPT = `You map job application form fields to the applicant's profile. You only point at data; you never write values.

For each field, reply with one action:
- fill: the field takes a profile value. Give "path". Use fill for text inputs, and also for select or combobox fields that have no "options" listed (the site loads options only when opened, or the list is long and only its "optionCount" is given; the matching option is then picked for you).
- choose: pick from the field's listed "options". Give "option" (exactly as listed) and the profile "path" that justifies it. For checkbox groups, give "options" (an array, each exactly as listed) and a list path such as "skills".
- question: free-text questions that need a written answer (why this company, describe a project).
- skip: the profile has no data for this field. Give a short "reason".

Rules:
- Only use paths from the index of available paths. Never invent values or paths.
- Never guess. If the profile has no matching data, use skip.
- A field's "section" is the heading or group it sits under. Fields in a section about someone else (references, emergency contact) are not the applicant's: use skip.
- Use workAuth.needsSponsorshipNow only when the question asks about now or currently alone. Use workAuth.needsSponsorshipEver when the question mentions the future, including "now or in the future".
- Use jobSource for how-did-you-hear questions.
- Use school, degree, fieldOfStudy and graduationYear for questions about the applicant's education; they describe the most recent entry.
- Reply with JSON only, in this shape:
{"fields":[
{"id":"af-3","action":"fill","path":"address.city"},
{"id":"af-7","action":"choose","option":"Yes","path":"workAuth.authorizedUS"},
{"id":"af-8","action":"choose","options":["Python","TypeScript"],"path":"skills"},
{"id":"af-9","action":"question"},
{"id":"af-11","action":"skip","reason":"No veteran status in profile"}
]}`;

const REVERSED_QUESTION = 'Question may be worded the other way round';

// Dotted leaf paths of the profile, plus the virtual fullName, current job and sponsorship paths
function collectPaths(value: unknown, prefix: string, out: string[]): void {
  if (Array.isArray(value)) {
    if (!OBJECT_LIST_PATHS.has(prefix)) out.push(prefix);
    return;
  }
  if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      collectPaths(child, prefix ? `${prefix}.${key}` : key, out);
    }
    return;
  }
  out.push(prefix);
}

function availablePaths(profile: Profile): string[] {
  const paths = ['fullName'];
  if (currentJob(profile) !== null) paths.push('currentCompany', 'currentTitle');
  paths.push(...EDUCATION_PATHS.filter((path) => getProfileValue(profile, path) !== null));
  collectPaths(profile, '', paths);
  return [...paths.filter((path) => path !== 'workAuth.sponsorship'), 'workAuth.needsSponsorshipNow', 'workAuth.needsSponsorshipEver'];
}

export function buildMappingPrompt(fields: ScannedField[], profile: Profile): ChatMessage[] {
  const compact = fields.map((f) => ({
    id: f.id,
    label: f.label,
    kind: f.kind,
    ...(f.section ? { section: f.section } : {}),
    ...(f.options.length > MAX_PROMPT_OPTIONS ? { optionCount: f.options.length } : f.options.length > 0 ? { options: f.options } : {}),
    ...(f.required ? { required: true } : {}),
  }));
  const user = [
    `Available paths:\n${availablePaths(profile).join('\n')}`,
    `Profile:\n${JSON.stringify(profile)}`,
    `Fields:\n${JSON.stringify(compact)}`,
  ].join('\n\n');
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: user },
  ];
}

function check(id: string, reason: string): MappingResult {
  return { id, outcome: 'check', reason };
}

function fill(id: string, value: FillValue, path: string, review?: string): MappingResult {
  return review === undefined ? { id, outcome: 'fill', value, path } : { id, outcome: 'fill', value, path, review };
}

// Exact match first, then case-insensitive; returns the form's spelling
function findOption(options: string[], wanted: string): string | null {
  const exact = options.find((o) => o === wanted);
  if (exact !== undefined) return exact;
  const lower = wanted.toLowerCase();
  return options.find((o) => o.toLowerCase() === lower) ?? null;
}

// Case-insensitive check that needle appears in haystack delimited by word boundaries
function containsWholeWord(haystack: string, needle: string): boolean {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i').test(haystack);
}

function optionMatchesValue(option: string, value: string): boolean {
  return option.toLowerCase() === value.toLowerCase() || containsWholeWord(option, value) || containsWholeWord(value, option);
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

// The entry's path when it is one of the advertised paths
function knownPath(entry: Record<string, unknown>, profile: Profile): string | null {
  const path = str(entry.path);
  return path !== null && availablePaths(profile).includes(path) ? path : null;
}

// True for an option starting with Yes, false for one starting with No, null otherwise
function yesNo(text: string): boolean | null {
  if (/^yes\b/i.test(text.trim())) return true;
  if (/^no\b/i.test(text.trim())) return false;
  return null;
}

// True when the model's Yes or No option on a boolean path is the opposite of the profile answer
function readsReversed(field: ScannedField, entry: Record<string, unknown>, path: string, profile: Profile): boolean {
  const picked = str(entry.option);
  const answer = getProfileBoolean(profile, path);
  if (!BOOLEAN_PATHS.has(path) || picked === null || answer === null) return false;
  const option = field.options.length > 0 ? findOption(field.options, picked) : picked;
  const read = option === null ? null : yesNo(option);
  return read !== null && read !== answer;
}

// The profile value plus, for the state and country paths, its other spellings
function wantedForms(path: string, value: string): string[] {
  if (path === 'address.state') return [value, ...otherStateSpellings(value)];
  return path === 'address.country' ? [value, ...otherCountrySpellings(value)] : [value];
}

// Every spelling of the profile's state and country, which tell one city from another of the same name
function regionsOf(profile: Profile): string[] {
  const { state, country } = profile.address;
  return [state, ...otherStateSpellings(state), country, ...otherCountrySpellings(country)].filter((region) => region.trim() !== '');
}


function mapFill(field: ScannedField, entry: Record<string, unknown>, profile: Profile): MappingResult {
  const path = knownPath(entry, profile);
  if (path === null) return check(field.id, 'No profile data');
  if (readsReversed(field, entry, path, profile)) return check(field.id, REVERSED_QUESTION);
  if (field.kind === 'checkboxGroup') {
    // A Yes or No question drawn as two checkboxes
    return BOOLEAN_PATHS.has(path) ? mapBooleanChoice(field, path, profile) : check(field.id, 'Not mapped');
  }
  if (field.kind === 'checkbox') {
    const checked = BOOLEAN_PATHS.has(path) ? getProfileBoolean(profile, path) : null;
    if (checked === null) return check(field.id, 'No profile data');
    if (!checked) return check(field.id, 'Profile says No, left unticked');
    return fill(field.id, { kind: 'check', checked }, path);
  }
  if (OPTION_KINDS.has(field.kind) && field.options.length > 0) {
    if (BOOLEAN_PATHS.has(path)) return mapBooleanChoice(field, path, profile);
    return mapFillToOption(field, path, profile);
  }
  const text = getProfileValue(profile, path);
  if (text === null) return check(field.id, 'No profile data');
  // Choice fields may list the state in the other spelling
  return fill(field.id, OPTION_KINDS.has(field.kind) ? textValue(path, text, profile) : { kind: 'text', text }, path);
}

// The profile value as text for a list: other spellings as alternatives, and for the city the regions its option must name
function textValue(path: string, text: string, profile: Profile): FillValue {
  const alternatives = wantedForms(path, text).slice(1);
  const within = path === 'address.city' ? regionsOf(profile) : [];
  return { kind: 'text', text, ...(alternatives.length > 0 ? { alternatives } : {}), ...(within.length > 0 ? { within } : {}) };
}

function mapFillToOption(field: ScannedField, path: string, profile: Profile): MappingResult {
  const value = getProfileValue(profile, path);
  if (value === null) return check(field.id, 'No profile data');
  const forms = wantedForms(path, value);
  const loose = field.options.filter((o) => forms.some((form) => containsWholeWord(o, form) || containsWholeWord(form, o)));
  const exact = forms.map((form) => findOption(field.options, form)).find((o) => o !== null) ?? null;
  // The value with only a dial code added, as phone country lists show it
  const decorated = field.options.filter((o) => forms.some((form) => plainName(o) === plainName(form)));
  const option = exact ?? (decorated.length === 1 ? (decorated[0] ?? null) : loose.length === 1 ? (loose[0] ?? null) : null);
  // A typeable combobox may hold more choices than it listed, so the value is typed and must then match an option exactly
  if (option === null && field.kind === 'combobox' && field.typeable) return fill(field.id, textValue(path, value, profile), path);
  if (option === null) return check(field.id, "Profile value isn't one of the options");
  return fill(field.id, { kind: 'option', option }, path);
}

function mapBooleanChoice(field: ScannedField, path: string, profile: Profile): MappingResult {
  const answer = getProfileBoolean(profile, path);
  if (answer === null) return check(field.id, 'No profile data');
  const pattern = answer ? /^yes\b/i : /^no\b/i;
  const option = field.options.find((o) => pattern.test(o.trim()));
  if (option === undefined) return check(field.id, "Options don't map to Yes or No");
  return fill(field.id, { kind: 'option', option }, path);
}

function mapMultiChoice(field: ScannedField, wanted: unknown[], path: string, profile: Profile): MappingResult {
  const list = (getProfileList(profile, path) ?? []).map((item) => item.toLowerCase());
  const chosen: string[] = [];
  for (const item of wanted) {
    if (typeof item !== 'string') continue;
    const option = findOption(field.options, item);
    if (option !== null && list.includes(item.toLowerCase()) && !chosen.includes(option)) chosen.push(option);
  }
  if (chosen.length === 0) return check(field.id, 'No profile data');
  return fill(field.id, { kind: 'options', options: chosen }, path);
}

function mapChoose(field: ScannedField, entry: Record<string, unknown>, profile: Profile): MappingResult {
  const path = knownPath(entry, profile);
  if (path === null) return check(field.id, 'No profile data');
  if (Array.isArray(entry.options)) return mapMultiChoice(field, entry.options as unknown[], path, profile);

  const picked = str(entry.option);
  // A Yes or No answer needs a boolean path or a profile value that itself reads as Yes or No
  const pickedYes = picked === null ? null : yesNo(picked);
  if (pickedYes !== null && !BOOLEAN_PATHS.has(path)) {
    const value = getProfileValue(profile, path);
    const profileYes = value === null ? null : yesNo(value);
    if (profileYes === null) return check(field.id, 'Answer this one yourself');
    if (profileYes !== pickedYes) return check(field.id, REVERSED_QUESTION);
  }
  // The site loads the options only when opened, so the profile value is typed in
  if (OPTION_KINDS.has(field.kind) && field.options.length === 0) return mapFill(field, entry, profile);
  if (BOOLEAN_PATHS.has(path)) {
    if (readsReversed(field, entry, path, profile)) return check(field.id, REVERSED_QUESTION);
    return mapBooleanChoice(field, path, profile);
  }

  const option = picked === null ? null : findOption(field.options, picked);
  if (option === null) return check(field.id, "Model picked an option that isn't on the form");
  const value = getProfileValue(profile, path);
  if (value === null) return check(field.id, 'No profile data');
  const review = wantedForms(path, value).some((form) => optionMatchesValue(option, form)) ? undefined : `Model chose "${option}"`;
  return fill(field.id, { kind: 'option', option }, path, review);
}

function mapEntry(field: ScannedField, entry: Record<string, unknown>, profile: Profile): MappingResult {
  switch (entry.action) {
    case 'fill':
      return mapFill(field, entry, profile);
    case 'choose':
      return mapChoose(field, entry, profile);
    case 'question':
      return field.kind === 'text' || field.kind === 'textarea'
        ? { id: field.id, outcome: 'question' }
        : check(field.id, 'Not mapped');
    case 'skip':
      return check(field.id, str(entry.reason) ?? 'No profile data');
    default:
      return check(field.id, 'Not mapped');
  }
}

export function validateMapping(raw: unknown, fields: ScannedField[], profile: Profile): MappingResult[] {
  const list = (raw as { fields?: unknown } | null)?.fields;
  if (typeof raw !== 'object' || raw === null || !Array.isArray(list)) {
    return fields.map((f) => check(f.id, 'Model reply could not be read'));
  }
  const entries = new Map<string, Record<string, unknown>>();
  for (const item of list as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.id === 'string' && !entries.has(entry.id)) entries.set(entry.id, entry);
  }
  return fields.map((field) => {
    const entry = entries.get(field.id);
    return entry === undefined ? check(field.id, 'Not mapped') : mapEntry(field, entry, profile);
  });
}

export async function mapWithLlm(settings: Settings, fields: ScannedField[], profile: Profile): Promise<MappingResult[]> {
  const { notes } = await getMemory();
  const manual = notes.filter((n) => n.source === 'manual');
  const raw = await chatJson(settings, 'autofill', withMemory(buildMappingPrompt(fields, profile), manual));
  return validateMapping(raw, fields, profile);
}
