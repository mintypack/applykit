import { browser } from 'wxt/browser';
import type { EducationEntry, Profile, WorkEntry } from '../types';

export const PROFILE_KEY = 'profile';

export const EMPTY_PROFILE: Profile = {
  firstName: '',
  lastName: '',
  preferredName: '',
  jobSource: '',
  email: '',
  phone: '',
  address: { line1: '', city: '', state: '', postalCode: '', country: '' },
  links: { linkedin: '', github: '', portfolio: '' },
  workAuth: { authorizedUS: null, sponsorship: null },
  eeo: { gender: '', race: '', hispanicLatino: '', veteran: '', disability: '' },
  work: [],
  education: [],
  skills: [],
};

export async function getProfile(): Promise<Profile> {
  const stored = (await browser.storage.local.get(PROFILE_KEY))[PROFILE_KEY] as Partial<Profile> | undefined;
  const base = structuredClone(EMPTY_PROFILE);
  return {
    ...base,
    ...stored,
    address: { ...base.address, ...stored?.address },
    links: { ...base.links, ...stored?.links },
    workAuth: {
      authorizedUS: stored?.workAuth?.authorizedUS ?? base.workAuth.authorizedUS,
      sponsorship: stored?.workAuth?.sponsorship ?? base.workAuth.sponsorship,
    },
    eeo: { ...base.eeo, ...stored?.eeo },
  };
}

export async function saveProfile(p: Profile): Promise<void> {
  await browser.storage.local.set({ [PROFILE_KEY]: p });
}

// Walk a dot path (array indexes allowed) through the profile
function resolvePath(p: Profile, path: string): unknown {
  let current: unknown = p;
  for (const part of path.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

// The work entry with no end date, when there is exactly one
export function currentJob(p: Profile): WorkEntry | null {
  const current = p.work.filter((entry) => entry.end === null);
  return current.length === 1 ? (current[0] ?? null) : null;
}

// The education entry that ends last; one still in progress counts as the latest
export function latestEducation(p: Profile): EducationEntry | null {
  const endOf = (entry: EducationEntry) => entry.end ?? '9999-12';
  return p.education.reduce<EducationEntry | null>((latest, entry) => (latest === null || endOf(entry) > endOf(latest) ? entry : latest), null);
}

// School, degree, field and graduation year of the latest education entry; undefined for any other path
function educationAnswer(p: Profile, path: string): string | null | undefined {
  const latest = latestEducation(p);
  switch (path) {
    case 'school':
      return latest?.school || null;
    case 'degree':
      return latest?.degree || null;
    case 'fieldOfStudy':
      return latest?.field || null;
    case 'graduationYear':
      return latest?.end?.slice(0, 4) || null;
    default:
      return undefined;
  }
}

// Sponsorship answers derived from the stored enum, null when unset
function sponsorshipAnswer(p: Profile, path: string): boolean | null | undefined {
  const { sponsorship } = p.workAuth;
  if (path !== 'workAuth.needsSponsorshipNow' && path !== 'workAuth.needsSponsorshipEver') return undefined;
  if (sponsorship === null) return null;
  if (path === 'workAuth.needsSponsorshipNow') return sponsorship === 'now';
  return sponsorship !== 'no';
}

export function getProfileValue(p: Profile, path: string): string | null {
  if (path === 'fullName') {
    return p.firstName && p.lastName ? `${p.firstName} ${p.lastName}` : null;
  }
  if (path === 'currentCompany') return currentJob(p)?.company || null;
  if (path === 'currentTitle') return currentJob(p)?.title || null;
  const education = educationAnswer(p, path);
  if (education !== undefined) return education;
  const sponsorship = sponsorshipAnswer(p, path);
  if (sponsorship !== undefined) return sponsorship === null ? null : sponsorship ? 'Yes' : 'No';
  const value = resolvePath(p, path);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string') return value === '' ? null : value;
  if (Array.isArray(value)) {
    const items = value.filter((item): item is string => typeof item === 'string');
    return items.length > 0 ? items.join(', ') : null;
  }
  return null;
}

export function getProfileBoolean(p: Profile, path: string): boolean | null {
  const sponsorship = sponsorshipAnswer(p, path);
  if (sponsorship !== undefined) return sponsorship;
  const value = resolvePath(p, path);
  return typeof value === 'boolean' ? value : null;
}

export function getProfileList(p: Profile, path: string): string[] | null {
  const value = resolvePath(p, path);
  if (!Array.isArray(value) || value.length === 0) return null;
  return value.filter((item): item is string => typeof item === 'string');
}
