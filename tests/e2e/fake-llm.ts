import http from 'node:http';
import type { AddressInfo } from 'node:net';

interface PromptField {
  id: string;
  label: string;
  kind: string;
}

export interface FakeLlm {
  baseUrl: string;
  requests: { fieldIds: string[]; labels: string[] }[];
  stop(): Promise<void>;
}

function action(field: PromptField): Record<string, string> {
  const label = field.label.toLowerCase();
  if (label.includes('city')) return { id: field.id, action: 'fill', path: 'address.city' };
  if (label.includes('referral')) return { id: field.id, action: 'fill', path: 'links.portfolio' };
  // Fields the scanner must skip as hidden; filling them here makes a scanner regression visible
  if (label.includes('fax') || label.includes('middle')) return { id: field.id, action: 'fill', path: 'preferredName' };
  if (label.includes('sponsorship')) return { id: field.id, action: 'fill', path: 'workAuth.needsSponsorshipNow' };
  if (field.kind === 'textarea') return { id: field.id, action: 'question' };
  return { id: field.id, action: 'skip', reason: 'No profile data' };
}

function fieldsFromPrompt(body: string): PromptField[] {
  const payload = JSON.parse(body) as { messages: { role: string; content: string }[] };
  const user = payload.messages.find((m) => m.role === 'user')?.content ?? '';
  const marker = 'Fields:\n';
  return JSON.parse(user.slice(user.lastIndexOf(marker) + marker.length)) as PromptField[];
}

export async function startFakeLlm(): Promise<FakeLlm> {
  const requests: FakeLlm['requests'] = [];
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
      const fields = fieldsFromPrompt(Buffer.concat(chunks).toString('utf8'));
      requests.push({ fieldIds: fields.map((f) => f.id), labels: fields.map((f) => f.label) });
      const content = JSON.stringify({ fields: fields.map(action) });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
