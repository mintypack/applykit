import http from 'node:http';
import type { AddressInfo } from 'node:net';

interface PromptField {
  id: string;
  label: string;
  kind: string;
}

interface ChatPayload {
  messages: { role: string; content: string }[];
}

// Opening words of the system messages in src/lib/autofill/mapping.ts, src/lib/answers/draft.ts and src/lib/answers/styleNote.ts and src/lib/match/keywords.ts
const MAPPING_SYSTEM = 'You map job application form fields';
const DRAFT_SYSTEM = 'Only use facts from the profile, the master, and memory.';
const STYLE_SYSTEM = 'You compare an answer drafted for a job application';
const KEYWORDS_SYSTEM = 'You read a job posting';

// Three sentences, longer than 200 characters, so a 200 character limit has to cut it
export const DRAFT_ANSWER =
  'I enjoy building tools that save people time, and this role puts that work at the centre of the team. ' +
  'My recent projects shipped browser extensions and small services used every day by real users. ' +
  'I would bring the same care for detail and steady delivery to this position.';

export interface FakeLlm {
  baseUrl: string;
  requests: { fieldIds: string[]; labels: string[] }[];
  // The user message of every drafting request
  drafts: string[];
  // The user message of every style-note request
  styleNotes: string[];
  stop(): Promise<void>;
}

function action(field: PromptField): Record<string, string> {
  const label = field.label.toLowerCase();
  // A whole word, so "ethnicity" is not taken for a city
  if (/\bcity\b/.test(label)) return { id: field.id, action: 'fill', path: 'address.city' };
  if (label.includes('referral')) return { id: field.id, action: 'fill', path: 'links.portfolio' };
  // Fields the scanner must skip as hidden; filling them here makes a scanner regression visible
  if (label.includes('fax') || label.includes('middle')) return { id: field.id, action: 'fill', path: 'preferredName' };
  if (label.includes('sponsorship')) return { id: field.id, action: 'fill', path: 'workAuth.needsSponsorshipNow' };
  // A Workday Yes/No dropdown the model answers; its list is captured open, so the pick shows as an option click
  if (label.includes('overtime')) return { id: field.id, action: 'fill', path: 'workAuth.authorizedUS' };
  if (label.includes('gender')) return { id: field.id, action: 'fill', path: 'eeo.gender' };
  if (field.kind === 'textarea') return { id: field.id, action: 'question' };
  return { id: field.id, action: 'skip', reason: 'No profile data' };
}

function fieldsFromPrompt(user: string): PromptField[] {
  const marker = 'Fields:\n';
  return JSON.parse(user.slice(user.lastIndexOf(marker) + marker.length)) as PromptField[];
}

export async function startFakeLlm(): Promise<FakeLlm> {
  const requests: FakeLlm['requests'] = [];
  const drafts: string[] = [];
  const styleNotes: string[] = [];

  // The model's reply to a prompt, or null for a prompt this fake does not know
  function reply(payload: ChatPayload): string | null {
    const system = payload.messages.find((m) => m.role === 'system')?.content ?? '';
    const user = payload.messages.find((m) => m.role === 'user')?.content ?? '';
    if (system.startsWith(MAPPING_SYSTEM)) {
      const fields = fieldsFromPrompt(user);
      requests.push({ fieldIds: fields.map((f) => f.id), labels: fields.map((f) => f.label) });
      return JSON.stringify({ fields: fields.map(action) });
    }
    if (system.includes(DRAFT_SYSTEM)) {
      drafts.push(user);
      return DRAFT_ANSWER;
    }
    if (system.startsWith(STYLE_SYSTEM)) {
      styleNotes.push(user);
      return 'NONE';
    }
    if (system.startsWith(KEYWORDS_SYSTEM)) {
      return JSON.stringify({
        title: 'Frontend Engineer',
        company: 'Globex',
        location: 'Remote',
        high: [{ term: 'TypeScript', variants: [] }, { term: 'React', variants: [] }],
        low: [{ term: 'GraphQL', variants: [] }],
      });
    }
    return null;
  }

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', '*');
      if (req.method === 'OPTIONS') {
        res.writeHead(204).end();
        return;
      }
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
        res.writeHead(404).end();
        return;
      }
      const content = reply(JSON.parse(Buffer.concat(chunks).toString('utf8')) as ChatPayload);
      if (content === null) {
        res.writeHead(500).end('Unexpected prompt');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    drafts,
    styleNotes,
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
