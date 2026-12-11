import { KNOWN_BOARDS, detectSource } from '../autofill/source';
import type { AnswerLogEntry } from '../storage/answerLog';
import type { Application, GivenAnswer } from '../types';

export const ATS_HOSTS = [
  'myworkdayjobs.com',
  'myworkdaysite.com',
  'greenhouse.io',
  'lever.co',
  'ashbyhq.com',
  'smartrecruiters.com',
  'icims.com',
  'workable.com',
];

const TRACKING_PARAMS = new Set(['gh_src', 'source', 'src', 'ref', 'refid', 'trk', 'lever-source', 'lever-origin']);
const APPLY_SUFFIX = /\/apply\/(?:applymanually|autofillwithresume|usemylastapplication)$|\/apply$|\/application$/i;
const LINKEDIN_VIEW_PATH = /^\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/;
const WORKDAY_LOCALE = /^\/[a-z]{2}-[A-Z]{2}(?=\/|$)/;
const COMPANY_SUFFIXES = new Set(['inc', 'llc', 'ltd', 'corp', 'co']);

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

function hostIsOrEndsWith(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export function jobKey(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

  if (hostIsOrEndsWith(host, 'linkedin.com')) {
    const id = parsed.searchParams.get('currentJobId') ?? LINKEDIN_VIEW_PATH.exec(parsed.pathname)?.[1];
    if (id !== undefined && id !== null && /^\d+$/.test(id)) return `linkedin.com/jobs/view/${id}`;
  }
  if (hostIsOrEndsWith(host, 'indeed.com')) {
    const id = parsed.searchParams.get('jk') ?? parsed.searchParams.get('vjk');
    if (id) return `indeed.com/viewjob?jk=${id}`;
  }

  let path = parsed.pathname;
  if (hostIsOrEndsWith(host, 'myworkdayjobs.com')) path = path.replace(WORKDAY_LOCALE, '');
  path = path.replace(/\/$/, '').replace(APPLY_SUFFIX, '');

  const kept = [...parsed.searchParams.entries()]
    .filter(([name]) => {
      const lower = name.toLowerCase();
      return !lower.startsWith('utm_') && !TRACKING_PARAMS.has(lower);
    })
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const query = kept.length > 0 ? `?${new URLSearchParams(kept).toString()}` : '';
  return `${host}${path}${query}`;
}

export function urlMatches(app: Application, key: string | null): boolean {
  if (key === null) return false;
  return [app.postingUrl, app.applicationUrl].some((url) => url !== '' && jobKey(url) === key);
}

function normalizeJobText(text: string): string {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter((word) => word !== '');
  if (words.length > 0 && COMPANY_SUFFIXES.has(words[words.length - 1] ?? '')) words.pop();
  return words.join(' ');
}

export function sameJobText(a: string, b: string): boolean {
  const left = normalizeJobText(a);
  return left !== '' && left === normalizeJobText(b);
}

export function findJob(
  apps: Application[],
  page: { url: string; title: string; company: string },
): { match: Application | null; similar: Application[] } {
  const key = jobKey(page.url);
  const match = apps.find((app) => urlMatches(app, key)) ?? null;
  if (match !== null) return { match, similar: [] };
  const similar = apps.filter(
    (app) => sameJobText(app.title, page.title) && sameJobText(app.company, page.company),
  );
  return { match: null, similar };
}

// Logged answers given on the entry's job that the entry does not hold yet
export function answersForJob(log: AnswerLogEntry[], app: Application): GivenAnswer[] {
  return log
    .filter((entry) => urlMatches(app, jobKey(entry.url)))
    .filter((entry) => !app.answers.some((given) => given.question === entry.question && given.at === entry.at))
    .map(({ question, answer, at }) => ({ question, answer, at }));
}

export function sourceOf(url: string): string {
  const detected = detectSource(url);
  if (detected !== null) return detected;
  const host = hostOf(url);
  if (host === null) return '';
  const board = KNOWN_BOARDS.find((entry) => hostIsOrEndsWith(host, entry.domain));
  return board?.name ?? host;
}

export function onJobBoard(url: string): boolean {
  const host = hostOf(url);
  if (host === null) return false;
  if (KNOWN_BOARDS.some((entry) => entry.name === sourceOf(url))) return true;
  return ATS_HOSTS.some((domain) => hostIsOrEndsWith(host, domain));
}
