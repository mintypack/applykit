const SOURCE_PARAMS = new Set(['source', 'src', 'utm_source']);

export const KNOWN_BOARDS: { key: string; name: string; domain: string }[] = [
  { key: 'linkedin', name: 'LinkedIn', domain: 'linkedin.com' },
  { key: 'indeed', name: 'Indeed', domain: 'indeed.com' },
  { key: 'glassdoor', name: 'Glassdoor', domain: 'glassdoor.com' },
  { key: 'handshake', name: 'Handshake', domain: 'joinhandshake.com' },
  { key: 'ziprecruiter', name: 'ZipRecruiter', domain: 'ziprecruiter.com' },
  { key: 'simplify', name: 'Simplify', domain: 'simplify.jobs' },
];

// The display name of the job board a link came from, or null when the URL names none we know
export function detectSource(url: string): string | null {
  let params: URLSearchParams;
  try {
    params = new URL(url).searchParams;
  } catch {
    return null;
  }
  for (const [key, value] of params) {
    if (!SOURCE_PARAMS.has(key.toLowerCase())) continue;
    const board = KNOWN_BOARDS.find((entry) => entry.key === value.toLowerCase().split(/[_-]/)[0]);
    if (board !== undefined) return board.name;
  }
  return null;
}
