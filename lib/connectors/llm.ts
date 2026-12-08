/**
 * LLM connector — backs agent & Wizard chat.
 *
 * Mirrors the brain.ts provider shape. LLM_PROVIDER picks the backend:
 *   gateway            (default) the Vercel AI Gateway, `"provider/model"` ids
 *   openai-compatible  any OpenAI-style /v1 endpoint: OpenAI, OpenRouter, Ollama,
 *                      LM Studio, a company proxy (LLM_BASE_URL, LLM_API_KEY, LLM_MODEL)
 *   anthropic          Anthropic's API directly (ANTHROPIC_API_KEY, LLM_MODEL)
 *   stub               deterministic and makes NO network call — so the whole
 *                      agent-chat stack is testable offline
 * Status stays honest: a missing key, URL or model ⇒ not_configured, never a
 * fake "connected".
 */
import { z } from 'zod';
import type { LanguageModel } from 'ai';
import { CRED_FILES, resolveCred, safeHttpUrl } from '@/lib/creds';
import type { ConnectorStatus } from '@/lib/connectors/types';

export type LlmRole = 'system' | 'user' | 'assistant' | 'tool';
export type LlmMessage = { role: LlmRole; content: string };

export type LlmToolSpec = {
  name: string;
  description: string;
  parameters: z.ZodTypeAny;
  execute: (args: Record<string, unknown>) => Promise<unknown>;
};

export type LlmToolCall = { name: string; args: unknown; result: unknown };

export type LlmChatRequest = {
  system?: string;
  messages: LlmMessage[];
  tools?: LlmToolSpec[];
  model?: string;
};

export type LlmChatResult = { text: string; toolCalls: LlmToolCall[] };

export interface LlmProvider {
  name: string;
  chat(req: LlmChatRequest): Promise<LlmChatResult>;
}

const GATEWAY_KEY = 'AI_GATEWAY_API_KEY';
const DEFAULT_MODEL = process.env.LLM_MODEL ?? 'anthropic/claude-sonnet-5';
/** The gateway model an agent with no stored model id runs on (the failover select's default, F9). */
export const LLM_DEFAULT_MODEL = DEFAULT_MODEL;

/** process.env first (Next auto-loads .env.local), then the operator's cred files. */
function resolveGatewayKey(): string | undefined {
  return resolveCred(GATEWAY_KEY, [CRED_FILES.agentsEnv, CRED_FILES.socialMedia]);
}

/** Stub trigger: a user message containing `use-tool:<name>` fires that tool. */
const STUB_TRIGGER = /use-tool:(\S+)/;

export const stubLlmProvider: LlmProvider = {
  name: 'stub',
  async chat(req) {
    const lastUser = [...req.messages].reverse().find((m) => m.role === 'user');
    const text = lastUser ? `stub-reply: ${lastUser.content}` : 'stub-reply';
    const toolCalls: LlmToolCall[] = [];
    const trigger = lastUser?.content.match(STUB_TRIGGER);
    if (trigger && req.tools) {
      const spec = req.tools.find((t) => t.name === trigger[1]);
      if (spec) {
        const args: Record<string, unknown> = {};
        const result = await spec.execute(args);
        toolCalls.push({ name: spec.name, args, result });
      }
    }
    return { text, toolCalls };
  },
};

/** Fresh .env.local first, then process.env, so a key saved from the UI works without a restart. */
const env = (name: string): string | undefined => resolveCred(name, [])?.trim() || undefined;

export const LLM_PROVIDERS = ['gateway', 'openai-compatible', 'anthropic', 'stub'] as const;

function providerName(): string {
  return (env('LLM_PROVIDER') ?? 'gateway').toLowerCase();
}

/** Where a real (non-stub) provider sends its calls, and what is still missing to do so. */
type SdkTarget = {
  name: string;
  label: string;
  detail: string;
  missing: string | null;
  model(requested?: string): Promise<LanguageModel>;
};

function sdkTarget(name: string): SdkTarget {
  if (name === 'openai-compatible') {
    const baseURL = safeHttpUrl(env('LLM_BASE_URL'));
    const modelId = env('LLM_MODEL');
    return {
      name,
      label: 'LLM (OpenAI-compatible)',
      detail: `${baseURL ?? 'LLM_BASE_URL unset'} · model ${modelId ?? 'unset'}`,
      missing: !baseURL ? 'LLM_BASE_URL (an http(s) URL)' : !modelId ? 'LLM_MODEL' : null,
      async model() {
        const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible');
        return createOpenAICompatible({ name: 'custom', baseURL: baseURL!, apiKey: env('LLM_API_KEY') }).chatModel(modelId!);
      },
    };
  }
  if (name === 'anthropic') {
    const apiKey = env('ANTHROPIC_API_KEY');
    const modelId = env('LLM_MODEL');
    return {
      name,
      label: 'LLM (Anthropic)',
      detail: `Anthropic API · model ${modelId ?? 'unset'}`,
      missing: !apiKey ? 'ANTHROPIC_API_KEY' : !modelId ? 'LLM_MODEL' : null,
      async model() {
        const { createAnthropic } = await import('@ai-sdk/anthropic');
        return createAnthropic({ apiKey })(modelId!);
      },
    };
  }
  if (name === 'gateway') {
    const key = resolveGatewayKey();
    return {
      name,
      label: 'LLM (Gateway)',
      detail: `Vercel AI Gateway · default model ${DEFAULT_MODEL}`,
      missing: key ? null : GATEWAY_KEY,
      async model(requested) {
        // Hydrate process.env from the operator's cred files so a key that
        // exists outside .env.local still works.
        if (!process.env.AI_GATEWAY_API_KEY) process.env.AI_GATEWAY_API_KEY = key;
        const { gateway } = await import('ai');
        return gateway(requested ?? DEFAULT_MODEL);
      },
    };
  }
  return {
    name,
    label: 'LLM',
    detail: `unknown LLM_PROVIDER "${name}"`,
    missing: `a valid LLM_PROVIDER (${LLM_PROVIDERS.join(', ')})`,
    model: () => Promise.reject(new Error(`unknown LLM_PROVIDER: ${name}`)),
  };
}

/** A real provider that calls the AI SDK. Only the gateway honours a per-agent
 *  `"provider/model"` id (failover, F9); the others always run LLM_MODEL. */
export function createSdkProvider(name: string = providerName()): LlmProvider {
  return {
    name,
    async chat(req) {
      // Fail fast with an honest message instead of letting the SDK hang.
      const target = sdkTarget(name);
      if (target.missing) {
        throw new Error(`${target.missing} is not set — add it to .env.local to enable agent chat.`);
      }
      const { generateText, tool, stepCountIs } = await import('ai');
      const tools = Object.fromEntries(
        (req.tools ?? []).map((t) => [
          t.name,
          tool({ description: t.description, inputSchema: t.parameters, execute: t.execute }),
        ]),
      );
      const messages = req.messages
        .filter((m) => m.role !== 'tool')
        .map((m) => ({ role: m.role as 'system' | 'user' | 'assistant', content: m.content }));

      const result = await generateText({
        model: await target.model(name === 'gateway' ? req.model : undefined),
        system: req.system,
        messages,
        tools: req.tools?.length ? tools : undefined,
        stopWhen: stepCountIs(6),
      });

      const toolCalls: LlmToolCall[] = [];
      for (const step of result.steps ?? []) {
        const calls = step.toolCalls ?? [];
        const results = step.toolResults ?? [];
        for (const c of calls) {
          // Match the result to its call by id — a failed/missing tool result
          // can leave `toolResults` shorter than `toolCalls`, so positional
          // alignment would attach the wrong output to every later call.
          const hit = results.find((r) => r.toolCallId === c.toolCallId);
          toolCalls.push({ name: c.toolName, args: c.input, result: hit?.output });
        }
      }
      return { text: result.text, toolCalls };
    },
  };
}

export function getLlmProvider(): LlmProvider {
  const name = providerName();
  if (name === 'stub') return stubLlmProvider;
  return createSdkProvider(name);
}

export function chat(req: LlmChatRequest): Promise<LlmChatResult> {
  return getLlmProvider().chat(req);
}

export async function llmStatus(): Promise<ConnectorStatus> {
  const name = providerName();
  if (name === 'stub') {
    return { id: 'llm', name: 'LLM (stub)', kind: 'orchestration', state: 'connected', detail: 'stub provider active (tests)' };
  }
  const target = sdkTarget(name);
  const base = { id: 'llm', name: target.label, kind: 'orchestration' } as const;
  if (target.missing) {
    return { ...base, state: 'not_configured', detail: `Set ${target.missing} in .env.local to enable agent chat (${target.detail}).` };
  }
  return { ...base, state: 'connected', detail: target.detail };
}
