import { getProfileValue } from '../storage/profile';
import type { FieldKind, FillValue, Profile, ScannedField } from '../types';

interface Rule {
  test: RegExp;
  path: string;
  kinds?: FieldKind[];
}

const TEXT_AND_CHOICE_KINDS: FieldKind[] = ['text', 'email', 'tel', 'url', 'textarea', 'select', 'radio', 'combobox'];
const CHOICE_KINDS: FieldKind[] = ['select', 'radio', 'combobox'];

// Labels about someone or something other than the applicant
const NOT_THE_APPLICANT = /\b(birth|citizenship|extension|alternate|alternative|secondary|country code|dial(ing)? code|type|cover letter|employers?|compan(y|ies)|references?|referr\w*|supervisors?|managers?|school|emergency|spouse|relative)\b/;
// Sections that collect someone else's contact details
const OTHER_PERSON_SECTION = /reference|emergency/i;
const MAX_RULE_LABEL_WORDS = 6;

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

const US_STATES: Record<string, string> = {
  AL: 'Alabama',
  AK: 'Alaska',
  AZ: 'Arizona',
  AR: 'Arkansas',
  CA: 'California',
  CO: 'Colorado',
  CT: 'Connecticut',
  DE: 'Delaware',
  DC: 'District of Columbia',
  FL: 'Florida',
  GA: 'Georgia',
  HI: 'Hawaii',
  ID: 'Idaho',
  IL: 'Illinois',
  IN: 'Indiana',
  IA: 'Iowa',
  KS: 'Kansas',
  KY: 'Kentucky',
  LA: 'Louisiana',
  ME: 'Maine',
  MD: 'Maryland',
  MA: 'Massachusetts',
  MI: 'Michigan',
  MN: 'Minnesota',
  MS: 'Mississippi',
  MO: 'Missouri',
  MT: 'Montana',
  NE: 'Nebraska',
  NV: 'Nevada',
  NH: 'New Hampshire',
  NJ: 'New Jersey',
  NM: 'New Mexico',
  NY: 'New York',
  NC: 'North Carolina',
  ND: 'North Dakota',
  OH: 'Ohio',
  OK: 'Oklahoma',
  OR: 'Oregon',
  PA: 'Pennsylvania',
  RI: 'Rhode Island',
  SC: 'South Carolina',
  SD: 'South Dakota',
  TN: 'Tennessee',
  TX: 'Texas',
  UT: 'Utah',
  VT: 'Vermont',
  VA: 'Virginia',
  WA: 'Washington',
  WV: 'West Virginia',
  WI: 'Wisconsin',
  WY: 'Wyoming',
};

// Equivalent spellings of a value: itself, and its state abbreviation or full name
function spellings(value: string, pairStates: boolean): string[] {
  const lower = value.trim().toLowerCase();
  const forms = [lower];
  if (!pairStates) return forms;
  for (const [abbreviation, name] of Object.entries(US_STATES)) {
    if (lower === abbreviation.toLowerCase()) forms.push(name.toLowerCase());
    if (lower === name.toLowerCase()) forms.push(abbreviation.toLowerCase());
  }
  return forms;
}

function findOption(options: string[], value: string, pairStates: boolean): string | null {
  const forms = spellings(value, pairStates);
  return options.find((option) => forms.includes(option.trim().toLowerCase())) ?? null;
}

export function matchRule(field: ScannedField, profile: Profile): { value: FillValue; path: string } | null {
  const label = field.label.toLowerCase();
  // Questions and long labels go to the model, since a contact word in them rarely asks for the contact itself
  if (label.includes('?') || label.split(/\s+/).length > MAX_RULE_LABEL_WORDS) return null;
  if (NOT_THE_APPLICANT.test(label) || OTHER_PERSON_SECTION.test(field.section)) return null;
  const rule = RULES.find((r) => (r.kinds ?? TEXT_AND_CHOICE_KINDS).includes(field.kind) && r.test.test(label));
  if (!rule) return null;
  if (rule.path === 'resume') return { value: { kind: 'resume' }, path: rule.path };

  const profileValue = getProfileValue(profile, rule.path);
  if (profileValue === null) return null;
  if (!CHOICE_KINDS.includes(field.kind)) return { value: { kind: 'text', text: profileValue }, path: rule.path };

  const option = findOption(field.options, profileValue, rule.path === 'address.state');
  return option === null ? null : { value: { kind: 'option', option }, path: rule.path };
}
