import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  EMPTY_PROFILE,
  getProfile,
  getProfileBoolean,
  getProfileList,
  getProfileValue,
  saveProfile,
} from '../../../src/lib/storage/profile';
import type { Profile } from '../../../src/lib/types';

const profile: Profile = {
  ...EMPTY_PROFILE,
  firstName: 'First',
  lastName: 'Last',
  email: 'a@b.co',
  work: [{ company: 'Acme', title: 'Dev', location: '', start: '2020-01', end: null, description: '' }],
  workAuth: { authorizedUS: true, sponsorship: 'no' },
  skills: ['Python', 'SQL'],
};

describe('profile storage', () => {
  beforeEach(() => fakeBrowser.reset());

  it('returns the empty profile when nothing saved', async () => {
    expect(await getProfile()).toEqual(EMPTY_PROFILE);
  });

  it('returns a copy that does not share arrays with the empty profile', async () => {
    const first = await getProfile();
    first.work.push(profile.work[0]!);
    first.skills.push('Python');
    expect((await getProfile()).work).toEqual([]);
    expect((await getProfile()).skills).toEqual([]);
    expect(EMPTY_PROFILE.work).toEqual([]);
    expect(EMPTY_PROFILE.skills).toEqual([]);
  });

  it('drops unknown workAuth keys from storage', async () => {
    await fakeBrowser.storage.local.set({ profile: { workAuth: { authorizedUS: true, staleKey: true } } });
    expect((await getProfile()).workAuth).toEqual({ authorizedUS: true, sponsorship: null });
  });

  it('round-trips a saved profile', async () => {
    await saveProfile(profile);
    expect(await getProfile()).toEqual(profile);
  });
});

describe('getProfileValue', () => {
  it('reads array indexes', () => expect(getProfileValue(profile, 'work.0.company')).toBe('Acme'));
  it('maps booleans to Yes/No', () => {
    expect(getProfileValue(profile, 'workAuth.authorizedUS')).toBe('Yes');
    expect(getProfileValue(profile, 'workAuth.needsSponsorshipNow')).toBe('No');
  });
  it('returns null for null booleans', () => {
    expect(getProfileValue(EMPTY_PROFILE, 'workAuth.authorizedUS')).toBeNull();
  });
  it('returns null for empty strings', () => expect(getProfileValue(profile, 'eeo.veteran')).toBeNull());
  it('returns null for missing paths', () => expect(getProfileValue(profile, 'links.nope')).toBeNull());
  it('builds fullName', () => {
    expect(getProfileValue(profile, 'fullName')).toBe('First Last');
    expect(getProfileValue({ ...profile, lastName: '' }, 'fullName')).toBeNull();
  });
  it('joins string arrays', () => {
    expect(getProfileValue(profile, 'skills')).toBe('Python, SQL');
    expect(getProfileValue(EMPTY_PROFILE, 'skills')).toBeNull();
  });
});

describe('current job paths', () => {
  const job = { company: 'Acme', title: 'Dev', location: '', start: '2020-01', end: null, description: '' };
  const past = { ...job, company: 'Initech', title: 'Intern', end: '2019-12' };

  it('answers education paths from the entry that ends last', () => {
    const bs = { school: 'State U', degree: 'BS', field: 'Computer Science', start: '2017-09', end: '2021-05', gpa: '' };
    const ms = { school: 'Tech U', degree: 'MS', field: 'Robotics', start: '2021-09', end: '2023-05', gpa: '' };
    const p = { ...EMPTY_PROFILE, education: [ms, bs] };
    expect(['school', 'degree', 'fieldOfStudy', 'graduationYear'].map((path) => getProfileValue(p, path))).toEqual(['Tech U', 'MS', 'Robotics', '2023']);
    const studying = { ...EMPTY_PROFILE, education: [ms, { ...bs, school: 'Night U', end: null }] };
    expect(getProfileValue(studying, 'school')).toBe('Night U');
    expect(getProfileValue(studying, 'graduationYear')).toBeNull();
    expect(getProfileValue(EMPTY_PROFILE, 'school')).toBeNull();
  });

  it('resolves currentCompany and currentTitle from the one current job', () => {
    const p = { ...EMPTY_PROFILE, work: [past, job] };
    expect(getProfileValue(p, 'currentCompany')).toBe('Acme');
    expect(getProfileValue(p, 'currentTitle')).toBe('Dev');
  });

  it('is null with no current job', () => {
    expect(getProfileValue({ ...EMPTY_PROFILE, work: [past] }, 'currentCompany')).toBeNull();
  });

  it('is null with two current jobs', () => {
    const p = { ...EMPTY_PROFILE, work: [job, { ...job, company: 'Globex' }] };
    expect(getProfileValue(p, 'currentCompany')).toBeNull();
    expect(getProfileValue(p, 'currentTitle')).toBeNull();
  });
});

describe('sponsorship virtual paths', () => {
  const withSponsorship = (sponsorship: Profile['workAuth']['sponsorship']): Profile => ({
    ...EMPTY_PROFILE,
    workAuth: { authorizedUS: null, sponsorship },
  });
  const cases = [
    ['future', false, true],
    ['now', true, true],
    ['no', false, false],
    [null, null, null],
  ] as const;

  it.each(cases)('resolves %s to now=%s ever=%s', (sponsorship, now, ever) => {
    const p = withSponsorship(sponsorship);
    expect(getProfileBoolean(p, 'workAuth.needsSponsorshipNow')).toBe(now);
    expect(getProfileBoolean(p, 'workAuth.needsSponsorshipEver')).toBe(ever);
    const text = (value: boolean | null) => (value === null ? null : value ? 'Yes' : 'No');
    expect(getProfileValue(p, 'workAuth.needsSponsorshipNow')).toBe(text(now));
    expect(getProfileValue(p, 'workAuth.needsSponsorshipEver')).toBe(text(ever));
  });
});

describe('getProfileBoolean', () => {
  it('returns the raw boolean', () => expect(getProfileBoolean(profile, 'workAuth.needsSponsorshipNow')).toBe(false));
  it('returns null for non-booleans', () => expect(getProfileBoolean(profile, 'email')).toBeNull());
});

describe('getProfileList', () => {
  it('returns the array', () => expect(getProfileList(profile, 'skills')).toEqual(['Python', 'SQL']));
  it('returns null when empty', () => expect(getProfileList(EMPTY_PROFILE, 'skills')).toBeNull());
});
