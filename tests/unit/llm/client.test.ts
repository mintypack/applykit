import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatJson, chatText, LlmError, testConnection } from '../../../src/lib/llm/client';
import type { Settings } from '../../../src/lib/types';

const settings: Settings = {
  baseUrl: 'https://openrouter.ai/api/v1',
  apiKey: 'sk-secret',
  model: 'm1',
  effort: { autofill: 'low', answers: null, tailoring: null },
  instructions: { answers: '', coverLetters: '', tailoring: '' },
};
const messages = [{ role: 'user' as const, content: 'hi' }];

function okResponse(content: unknown): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
}
function errResponse(status: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
function lastBody(call = 0): Record<string, unknown> {
  const init = fetchMock.mock.calls[call]![1];
  return JSON.parse(init.body as string) as Record<string, unknown>;
}
function lastHeaders(call = 0): Record<string, string> {
  return fetchMock.mock.calls[call]![1].headers as Record<string, string>;
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('chatJson failures', () => {
  it('passes an abort signal and reports a timeout in plain words', async () => {
    fetchMock.mockRejectedValue(new DOMException('The operation timed out.', 'TimeoutError'));
    const error = await chatJson(settings, 'autofill', messages).catch((e: unknown) => e);
    expect(fetchMock.mock.calls[0]![1].signal).toBeInstanceOf(AbortSignal);
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).message).toBe('The model did not answer within 60 seconds');
  });

  it('reports a timeout while the body is still arriving', async () => {
    const response = new Response('{}', { status: 200 });
    vi.spyOn(response, 'text').mockRejectedValue(new DOMException('The operation timed out.', 'TimeoutError'));
    fetchMock.mockResolvedValue(response);
    await expect(chatJson(settings, 'autofill', messages)).rejects.toThrow('The model did not answer within 60 seconds');
  });

  it('surfaces the provider error from a 200 body with no content', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'Rate limit exceeded: free-models-per-day', code: 429 } }), { status: 200 }),
    );
    await expect(chatJson(settings, 'autofill', messages)).rejects.toThrow(
      'LLM provider error: Rate limit exceeded: free-models-per-day',
    );
  });

  it('caps a long JSON error message at 300 characters', async () => {
    fetchMock.mockResolvedValue(errResponse(500, { error: { message: 'x'.repeat(1000) } }));
    const error = (await chatJson(settings, 'autofill', messages).catch((e: unknown) => e)) as LlmError;
    expect(error.message).toBe(`LLM request failed (500): ${'x'.repeat(300)}`);
  });
});

describe('chatJson', () => {
  it('sends reasoning_effort when set', async () => {
    fetchMock.mockResolvedValue(okResponse('{"a":1}'));
    expect(await chatJson(settings, 'autofill', messages)).toEqual({ a: 1 });
    expect(lastBody().reasoning_effort).toBe('low');
    expect(lastBody().response_format).toEqual({ type: 'json_object' });
    expect(lastHeaders().Authorization).toBe('Bearer sk-secret');
  });

  it('omits reasoning_effort when null', async () => {
    fetchMock.mockResolvedValue(okResponse('{}'));
    await chatJson(settings, 'answers', messages);
    expect('reasoning_effort' in lastBody()).toBe(false);
  });

  it('chatJson reads effort from its group', async () => {
    fetchMock.mockResolvedValue(okResponse('{}'));
    await chatJson({ ...settings, effort: { autofill: 'low', answers: 'high', tailoring: null } }, 'answers', messages);
    expect(lastBody().reasoning_effort).toBe('high');
  });

  it('omits Authorization when key empty', async () => {
    fetchMock.mockResolvedValue(okResponse('{}'));
    await chatJson({ ...settings, apiKey: '' }, 'autofill', messages);
    expect('Authorization' in lastHeaders()).toBe(false);
  });

  it('does not double the slash when baseUrl has a trailing slash', async () => {
    fetchMock.mockResolvedValue(okResponse('{}'));
    await chatJson({ ...settings, baseUrl: 'https://x.test/v1/' }, 'autofill', messages);
    expect(fetchMock.mock.calls[0]![0]).toBe('https://x.test/v1/chat/completions');
  });

  it('retries without response_format on 400', async () => {
    fetchMock
      .mockResolvedValueOnce(errResponse(400, { error: { message: 'response_format unsupported' } }))
      .mockResolvedValueOnce(okResponse('{"a":2}'));
    expect(await chatJson(settings, 'autofill', messages)).toEqual({ a: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect('response_format' in lastBody(1)).toBe(false);
  });

  it('does not retry a 400 that is unrelated to response_format', async () => {
    fetchMock.mockResolvedValue(errResponse(400, { error: { message: 'bad model' } }));
    await expect(chatJson(settings, 'autofill', messages)).rejects.toThrow('bad model');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('throws LlmError with status and provider message, never the key', async () => {
    fetchMock.mockResolvedValue(errResponse(401, { error: { message: 'invalid key' } }));
    const err = await chatJson(settings, 'autofill', messages).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).status).toBe(401);
    expect((err as LlmError).message).toContain('invalid key');
    expect((err as LlmError).message).not.toContain('sk-secret');
  });

  it('throws LlmError when content is missing or empty', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ choices: [] }), { status: 200 }));
    await expect(chatJson(settings, 'autofill', messages)).rejects.toThrow(LlmError);
    fetchMock.mockResolvedValueOnce(okResponse(''));
    await expect(chatJson(settings, 'autofill', messages)).rejects.toThrow(/empty/i);
  });

  it('adds OLLAMA_ORIGINS hint for localhost 403', async () => {
    fetchMock.mockResolvedValue(errResponse(403, 'forbidden'));
    const err = await chatJson({ ...settings, baseUrl: 'http://localhost:11434/v1' }, 'autofill', messages).catch(
      (e: unknown) => e,
    );
    expect((err as LlmError).hint).toContain('OLLAMA_ORIGINS');
  });

  it('adds OLLAMA_ORIGINS hint when fetch throws on localhost', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const err = await chatJson({ ...settings, baseUrl: 'http://127.0.0.1:11434/v1' }, 'autofill', messages).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).hint).toContain('OLLAMA_ORIGINS');
  });

  it('adds no hint for remote hosts', async () => {
    fetchMock.mockResolvedValue(errResponse(403, 'forbidden'));
    const err = await chatJson(settings, 'autofill', messages).catch((e: unknown) => e);
    expect((err as LlmError).hint).toBeUndefined();
  });
});

describe('chatText', () => {
  it('returns content without response_format', async () => {
    fetchMock.mockResolvedValue(okResponse('hello'));
    expect(await chatText(settings, 'answers', messages)).toBe('hello');
    expect('response_format' in lastBody()).toBe(false);
  });
});

describe('testConnection', () => {
  it('returns ok with the configured model', async () => {
    fetchMock.mockResolvedValue(okResponse('{"ok":true}'));
    expect(await testConnection(settings)).toEqual({ ok: true, model: 'm1' });
  });

  it('never throws and carries message and hint', async () => {
    fetchMock.mockResolvedValue(errResponse(403, 'forbidden'));
    const result = await testConnection({ ...settings, baseUrl: 'http://localhost:11434/v1' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain('403');
      expect(result.hint).toContain('OLLAMA_ORIGINS');
    }
  });

  it('reports non-LlmError failures', async () => {
    fetchMock.mockResolvedValue(okResponse('not json'));
    const result = await testConnection(settings);
    expect(result.ok).toBe(false);
  });
});
