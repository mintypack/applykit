import type { Settings, TaskGroup, TestResult } from '../types';
import { parseJsonLoose } from './parse';

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

const OLLAMA_HINT = 'Ollama blocks browser extensions by default. Set OLLAMA_ORIGINS=chrome-extension://* and restart Ollama.';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export class LlmError extends Error {
  status?: number;
  hint?: string;

  constructor(message: string, options: { status?: number; hint?: string } = {}) {
    super(message);
    this.name = 'LlmError';
    this.status = options.status;
    this.hint = options.hint;
  }
}

function isLocalHost(baseUrl: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

// Extracts the provider's error message from a JSON body, falling back to the raw text
function errorDetail(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown };
    if (typeof parsed.error === 'string') return parsed.error;
    if (typeof parsed.error?.message === 'string') return parsed.error.message;
    if (typeof parsed.message === 'string') return parsed.message;
  } catch {
    // Body is not JSON
  }
  return body.trim().slice(0, 300);
}

async function post(settings: Settings, group: TaskGroup, messages: ChatMessage[], json: boolean): Promise<string> {
  const url = `${settings.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const local = isLocalHost(settings.baseUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`;
  const effort = settings.effort[group];
  const body: Record<string, unknown> = { model: settings.model, messages };
  if (json) body.response_format = { type: 'json_object' };
  if (effort !== null) body.reasoning_effort = effort;

  let response: Response;
  try {
    response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new LlmError(`Could not reach ${settings.baseUrl}: ${reason}`, { hint: local ? OLLAMA_HINT : undefined });
  }

  const raw = await response.text();
  if (!response.ok) {
    if (json && response.status === 400 && raw.includes('response_format')) {
      return post(settings, group, messages, false);
    }
    const detail = errorDetail(raw);
    throw new LlmError(`LLM request failed (${response.status})${detail ? `: ${detail}` : ''}`, {
      status: response.status,
      hint: local && response.status === 403 ? OLLAMA_HINT : undefined,
    });
  }

  let content: unknown;
  try {
    content = (JSON.parse(raw) as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content;
  } catch {
    throw new LlmError('LLM response was not valid JSON', { status: response.status });
  }
  if (typeof content !== 'string' || content.trim() === '') {
    throw new LlmError('LLM response had no message content (empty or missing choices[0].message.content)', {
      status: response.status,
    });
  }
  return content;
}

export async function chatJson(settings: Settings, group: TaskGroup, messages: ChatMessage[]): Promise<unknown> {
  return parseJsonLoose(await post(settings, group, messages, true));
}

export function chatText(settings: Settings, group: TaskGroup, messages: ChatMessage[]): Promise<string> {
  return post(settings, group, messages, false);
}

export async function testConnection(settings: Settings): Promise<TestResult> {
  try {
    await chatJson(settings, 'autofill', [{ role: 'user', content: 'Reply with exactly this JSON: {"ok":true}' }]);
    return { ok: true, model: settings.model };
  } catch (error) {
    if (error instanceof LlmError) return { ok: false, message: error.message, hint: error.hint };
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}
