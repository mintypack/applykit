const SOURCE_PARAMS = new Set(['source', 'src', 'utm_source']);

const KNOWN_SOURCES: Record<string, string> = {
  linkedin: 'LinkedIn',
  indeed: 'Indeed',
  glassdoor: 'Glassdoor',
  handshake: 'Handshake',
  ziprecruiter: 'ZipRecruiter',
  simplify: 'Simplify',
};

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
    const name = KNOWN_SOURCES[value.toLowerCase().split(/[_-]/)[0] ?? ''];
    if (name !== undefined) return name;
  }
  return null;
}
