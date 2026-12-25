import type { Env } from '../../config/env.js';
import { LIMITS } from '../../config/limits.js';

export interface ChatMessage {
  role: 'user' | 'coach';
  content: string;
}

export interface AiProvider {
  complete(system: string, messages: ChatMessage[], options: { json: boolean; timeoutMs?: number }): Promise<string>;
}

const DEFAULT_MODEL = { gemini: 'gemini-3.5-flash-lite', groq: 'openai/gpt-oss-20b' } as const;

async function post(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number = LIMITS.coach.timeoutMs): Promise<any> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`AI provider returned ${response.status}: ${(await response.text()).slice(0, 200)}`);
  return response.json();
}

/** Plain fetch, no SDK. Returns null when no key is set. */
export function createProvider(env: Env): AiProvider | null {
  if (!env.AI_API_KEY) return null;
  const model = env.AI_MODEL || DEFAULT_MODEL[env.AI_PROVIDER];

  const need = (text: unknown) => {
    if (typeof text !== 'string' || !text.trim()) throw new Error('AI provider returned no text');
    return text;
  };

  if (env.AI_PROVIDER === 'groq') {
    return {
      async complete(system, messages, { json, timeoutMs }) {
        const data = await post(
          'https://api.groq.com/openai/v1/chat/completions',
          { Authorization: `Bearer ${env.AI_API_KEY}` },
          {
            model,
            messages: [
              { role: 'system', content: system },
              ...messages.map((m) => ({ role: m.role === 'coach' ? 'assistant' : 'user', content: m.content })),
            ],
            ...(json ? { response_format: { type: 'json_object' } } : {}),
          },
          timeoutMs,
        );
        return need(data?.choices?.[0]?.message?.content);
      },
    };
  }

  return {
    async complete(system, messages, { json, timeoutMs }) {
      const data = await post(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        { 'x-goog-api-key': env.AI_API_KEY },
        {
          systemInstruction: { parts: [{ text: system }] },
          contents: messages.map((m) => ({ role: m.role === 'coach' ? 'model' : 'user', parts: [{ text: m.content }] })),
          ...(json ? { generationConfig: { responseMimeType: 'application/json' } } : {}),
        },
        timeoutMs,
      );
      return need(data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join(''));
    },
  };
}
