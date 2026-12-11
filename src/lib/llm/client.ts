import type { Settings, TaskGroup, TestResult } from '../types';
import { parseJsonLoose } from './parse';

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

const OLLAMA_HINT = 'Ollama blocks browser extensions by default. Set OLLAMA_ORIGINS=chrome-extension://* and restart Ollama.';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const TIMEOUT_MS = 60_000;
const TIMEOUT_MESSAGE = 'The model did not answer within 60 seconds';
const MAX_DETAIL_CHARS = 300;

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

// Provider error message from a parsed JSON body, or null when there is none
function providerError(parsed: { error?: { message?: unknown } | string; message?: unknown }): string | null {
  if (typeof parsed.error === 'string') return parsed.error;
  if (typeof parsed.error?.message === 'string') return parsed.error.message;
  if (typeof parsed.message === 'string') return parsed.message;
  return null;
}

// Extracts the provider's error message from a JSON body, falling back to the raw text, capped in length
function errorDetail(body: string): string {
  let detail = body.trim();
  try {
    detail = providerError(JSON.parse(body) as Parameters<typeof providerError>[0]) ?? detail;
  } catch {
    // Body is not JSON
  }
  return detail.slice(0, MAX_DETAIL_CHARS);
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && error.name === 'TimeoutError';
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
  let raw: string;
  try {
    response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    if (isTimeout(error)) throw new LlmError(TIMEOUT_MESSAGE);
    const reason = error instanceof Error ? error.message : String(error);
    throw new LlmError(`Could not reach ${settings.baseUrl}: ${reason}`, { hint: local ? OLLAMA_HINT : undefined });
  }
  try {
    raw = await response.text();
  } catch (error) {
    if (isTimeout(error)) throw new LlmError(TIMEOUT_MESSAGE);
    throw error;
  }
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

  let parsed: { choices?: { message?: { content?: unknown } }[]; error?: { message?: unknown } | string };
  try {
    parsed = (JSON.parse(raw) ?? {}) as typeof parsed;
  } catch {
    throw new LlmError('LLM response was not valid JSON', { status: response.status });
  }
  const content = parsed.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || content.trim() === '') {
    // Some providers, OpenRouter among them, answer 200 with an error body
    if (parsed.error !== undefined) {
      throw new LlmError(`LLM provider error: ${errorDetail(raw)}`, { status: response.status });
    }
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
