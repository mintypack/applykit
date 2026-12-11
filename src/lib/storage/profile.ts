import { browser } from 'wxt/browser';
import type { Profile, WorkEntry } from '../types';

const KEY = 'profile';

export const EMPTY_PROFILE: Profile = {
  firstName: '',
  lastName: '',
  preferredName: '',
  email: '',
  phone: '',
  address: { line1: '', city: '', state: '', postalCode: '', country: '' },
  links: { linkedin: '', github: '', portfolio: '' },
  workAuth: { authorizedUS: null, needsSponsorship: null },
  eeo: { gender: '', race: '', hispanicLatino: '', veteran: '', disability: '' },
  work: [],
  education: [],
  skills: [],
};

export async function getProfile(): Promise<Profile> {
  const stored = (await browser.storage.local.get(KEY))[KEY] as Partial<Profile> | undefined;
  const base = structuredClone(EMPTY_PROFILE);
  return {
    ...base,
    ...stored,
    address: { ...base.address, ...stored?.address },
    links: { ...base.links, ...stored?.links },
    workAuth: { ...base.workAuth, ...stored?.workAuth },
    eeo: { ...base.eeo, ...stored?.eeo },
  };
}

export async function saveProfile(p: Profile): Promise<void> {
  await browser.storage.local.set({ [KEY]: p });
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

export function getProfileValue(p: Profile, path: string): string | null {
  if (path === 'fullName') {
    return p.firstName && p.lastName ? `${p.firstName} ${p.lastName}` : null;
  }
  if (path === 'currentCompany') return currentJob(p)?.company || null;
  if (path === 'currentTitle') return currentJob(p)?.title || null;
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
  const value = resolvePath(p, path);
  return typeof value === 'boolean' ? value : null;
}

export function getProfileList(p: Profile, path: string): string[] | null {
  const value = resolvePath(p, path);
  if (!Array.isArray(value) || value.length === 0) return null;
  return value.filter((item): item is string => typeof item === 'string');
}
