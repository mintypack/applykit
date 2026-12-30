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

// Lower case without spaces or a trailing dial code, so "United States +1" and "United States+1" both read as "unitedstates"
export function plainName(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s*\(?\+\d+\)?\s*$/, '')
    .replace(/\s+/g, '');
}

const US_NAMES = ['United States', 'United States of America', 'USA', 'US'];

// The other names of the United States when value is one of them; empty for any other country
export function otherCountrySpellings(value: string): string[] {
  const lower = value.trim().toLowerCase();
  return US_NAMES.some((name) => name.toLowerCase() === lower) ? US_NAMES.filter((name) => name.toLowerCase() !== lower) : [];
}

// The other spelling of a US state or DC given as an abbreviation or full name; empty for anything else
export function otherStateSpellings(value: string): string[] {
  const lower = value.trim().toLowerCase();
  const others: string[] = [];
  for (const [abbreviation, name] of Object.entries(US_STATES)) {
    if (lower === abbreviation.toLowerCase()) others.push(name);
    if (lower === name.toLowerCase()) others.push(abbreviation);
  }
  return others;
}
