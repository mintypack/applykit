import { getProfileValue } from '../storage/profile';
import { otherStateSpellings } from './states';
import type { FieldKind, FillValue, Profile, ScannedField } from '../types';

interface Rule {
  test: RegExp;
  path: string;
  kinds?: FieldKind[];
}

const TEXT_AND_CHOICE_KINDS: FieldKind[] = ['text', 'email', 'tel', 'url', 'textarea', 'select', 'radio', 'combobox'];
const CHOICE_KINDS: FieldKind[] = ['select', 'radio', 'combobox'];

// Labels about someone or something other than the applicant
const NOT_THE_APPLICANT = /\b(birth|citizenship|extension|alternate|alternative|secondary|country code|phone code|dial(ing)? code|type|cover letter|employers?|compan(y|ies)|references?|referr\w*|supervisors?|managers?|school|emergency|spouse|relative)\b/;
// Sections that collect someone else's contact details
export const OTHER_PERSON_SECTION = /\breferences?\b|\bemergency\b/i;
const MAX_RULE_LABEL_WORDS = 6;
const HOW_DID_YOU_HEAR = /how did you (hear|find|learn) about|where did you (hear|find|learn) about|how did you hear/i;

// Ordered: the first matching rule wins, so specific rules come before general ones
const RULES: Rule[] = [
  { test: /\bpreferred (first )?name\b|\bnickname\b|\bgoes by\b/, path: 'preferredName' },
  { test: /\b(first|given) name\b|^first$/, path: 'firstName' },
  { test: /\b(last|family) name\b|\bsurname\b|^last$/, path: 'lastName' },
  { test: /^(your |legal )?(full )?name$|\bfull name\b/, path: 'fullName' },
  { test: /\be-?mail\b/, path: 'email' },
  { test: /\b(tele)?phone\b|\bmobile\b|\bcell\b/, path: 'phone' },
  { test: /linkedin/, path: 'links.linkedin' },
  { test: /github/, path: 'links.github' },
  { test: /\bportfolio\b|\bwebsite\b|\bweb site\b|\bpersonal (site|url)\b/, path: 'links.portfolio' },
  { test: /^(street )?address( line)?( 1)?$|\baddress line 1\b|\bstreet address\b/, path: 'address.line1' },
  { test: /^city( of residence)?$/, path: 'address.city' },
  { test: /^(state|province)( of residence)?$|state\s*[/,]\s*province|state or province/, path: 'address.state' },
  { test: /\b(postal|zip)( code)?\b|\bpostcode\b/, path: 'address.postalCode' },
  { test: /^country( of residence)?$/, path: 'address.country' },
  { test: /\b(resume|cv|curriculum vitae)\b/, path: 'resume', kinds: ['file'] },
];

function findOption(options: string[], value: string, pairStates: boolean): string | null {
  const forms = [value, ...(pairStates ? otherStateSpellings(value) : [])].map((form) => form.trim().toLowerCase());
  return options.find((option) => forms.includes(option.trim().toLowerCase())) ?? null;
}

// A how-did-you-hear question answered from the job source; no option that matches leaves the field pending
function matchJobSource(field: ScannedField, profile: Profile): { value: FillValue; path: string } | null {
  const source = getProfileValue(profile, 'jobSource');
  if (source === null) return null;
  if (!CHOICE_KINDS.includes(field.kind)) return { value: { kind: 'text', text: source }, path: 'jobSource' };
  const option = field.options.find((o) => o === source) ?? findOption(field.options, source, false);
  return option === null ? null : { value: { kind: 'option', option }, path: 'jobSource' };
}

// The rule that would apply to a label, or null when a guard sends the field to the model
function findRule(field: { label: string; section: string; kind?: FieldKind }): Rule | null {
  const label = field.label.toLowerCase();
  // Questions and long labels go to the model, since a contact word in them rarely asks for the contact itself
  if (label.includes('?') || label.split(/\s+/).length > MAX_RULE_LABEL_WORDS) return null;
  if (NOT_THE_APPLICANT.test(label) || OTHER_PERSON_SECTION.test(field.section)) return null;
  return RULES.find((r) => (field.kind === undefined || (r.kinds ?? TEXT_AND_CHOICE_KINDS).includes(field.kind)) && r.test.test(label)) ?? null;
}

// True when a rule regex would claim the field, ignoring kind and the how-did-you-hear rule
export function matchesAnyRule(field: { label: string; section: string }): boolean {
  return findRule(field) !== null;
}

export function matchRule(field: ScannedField, profile: Profile): { value: FillValue; path: string } | null {
  if (HOW_DID_YOU_HEAR.test(field.label) && TEXT_AND_CHOICE_KINDS.includes(field.kind) && !OTHER_PERSON_SECTION.test(field.section)) {
    return matchJobSource(field, profile);
  }
  const rule = findRule(field);
  if (!rule) return null;
  if (rule.path === 'resume') return { value: { kind: 'resume' }, path: rule.path };

  const profileValue = getProfileValue(profile, rule.path);
  if (profileValue === null) return null;
  if (!CHOICE_KINDS.includes(field.kind)) return { value: { kind: 'text', text: profileValue }, path: rule.path };

  const option = findOption(field.options, profileValue, rule.path === 'address.state');
  return option === null ? null : { value: { kind: 'option', option }, path: rule.path };
}
