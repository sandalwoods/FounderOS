import { afterEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { chat, llmStatus } from '@/lib/connectors/llm';

const KEY = 'AI_GATEWAY_API_KEY';
const VARS = [KEY, 'LLM_PROVIDER', 'LLM_MODEL', 'LLM_BASE_URL', 'LLM_API_KEY', 'ANTHROPIC_API_KEY'] as const;
const prev = Object.fromEntries(VARS.map((v) => [v, process.env[v]]));

afterEach(() => {
  for (const v of VARS) {
    if (prev[v] === undefined) delete process.env[v];
    else process.env[v] = prev[v];
  }
  vi.restoreAllMocks();
});

describe('llmStatus — honest connector state', () => {
  test('not_configured when no gateway key is present', async () => {
    delete process.env[KEY];
    const status = await llmStatus();
    expect(status.state).toBe('not_configured');
    expect(status.kind).toBe('orchestration');
    expect(status.id).toBe('llm');
  });

  test('connected when the gateway key is present', async () => {
    process.env[KEY] = 'test-gateway-key';
    const status = await llmStatus();
    expect(status.state).toBe('connected');
    expect(status.detail.length).toBeGreaterThan(0);
  });
});

describe('stub provider chat — deterministic, no network', () => {
  test('echoes the last user message and makes no network call', async () => {
    process.env.LLM_PROVIDER = 'stub';
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const res = await chat({ messages: [{ role: 'user', content: 'hello there' }] });
    expect(res.text).toContain('hello there');
    expect(res.toolCalls).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('executes a tool when the prompt carries the trigger token', async () => {
    process.env.LLM_PROVIDER = 'stub';
    let calledWith: unknown = 'NOT_CALLED';
    const res = await chat({
      messages: [{ role: 'user', content: 'use-tool:lookup find the thing' }],
      tools: [
        {
          name: 'lookup',
          description: 'look something up',
          parameters: z.object({}),
          execute: async (args) => {
            calledWith = args;
            return { ok: true, value: 42 };
          },
        },
      ],
    });
    expect(calledWith).not.toBe('NOT_CALLED');
    expect(res.toolCalls.map((c) => c.name)).toContain('lookup');
    expect(res.toolCalls[0].result).toEqual({ ok: true, value: 42 });
  });
});

describe('own providers — openai-compatible and anthropic', () => {
  test('openai-compatible is not_configured until it has a base URL and a model', async () => {
    process.env.LLM_PROVIDER = 'openai-compatible';
    delete process.env.LLM_BASE_URL;
    delete process.env.LLM_MODEL;
    expect((await llmStatus()).state).toBe('not_configured');
    process.env.LLM_BASE_URL = 'not a url';
    process.env.LLM_MODEL = 'llama3.1';
    expect((await llmStatus()).detail).toContain('LLM_BASE_URL');
    process.env.LLM_BASE_URL = 'http://localhost:11434/v1';
    const status = await llmStatus();
    expect(status.state).toBe('connected');
    expect(status.name).toBe('LLM (OpenAI-compatible)');
    expect(status.detail).toContain('llama3.1');
  });

  test('openai-compatible chat posts to the configured endpoint with the key and model', async () => {
    process.env.LLM_PROVIDER = 'openai-compatible';
    process.env.LLM_BASE_URL = 'https://llm.example.test/v1';
    process.env.LLM_MODEL = 'my-model';
    process.env.LLM_API_KEY = 'sk-test';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'c1',
          object: 'chat.completion',
          created: 0,
          model: 'my-model',
          choices: [{ index: 0, message: { role: 'assistant', content: 'hi from my endpoint' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const res = await chat({ messages: [{ role: 'user', content: 'hello' }], model: 'anthropic/ignored' });
    expect(res.text).toBe('hi from my endpoint');
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toBe('https://llm.example.test/v1/chat/completions');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer sk-test');
    expect(JSON.parse(String(init?.body)).model).toBe('my-model');
  });

  test('anthropic needs its key and a model, and says which is missing', async () => {
    process.env.LLM_PROVIDER = 'anthropic';
    delete process.env.ANTHROPIC_API_KEY;
    process.env.LLM_MODEL = 'claude-sonnet-4-5';
    const status = await llmStatus();
    expect(status.state).toBe('not_configured');
    expect(status.detail).toContain('ANTHROPIC_API_KEY');
    await expect(chat({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toThrow('ANTHROPIC_API_KEY is not set');
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
    expect((await llmStatus()).state).toBe('connected');
  });

  test('an unknown provider is never reported as connected', async () => {
    process.env.LLM_PROVIDER = 'devin';
    const status = await llmStatus();
    expect(status.state).toBe('not_configured');
    expect(status.detail).toContain('unknown LLM_PROVIDER');
    await expect(chat({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toThrow('LLM_PROVIDER');
  });
});
