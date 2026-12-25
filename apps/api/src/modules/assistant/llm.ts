import { openAiUrl } from '../../common/openai-url.js';

/**
 * OpenAI-compatible chat client (architecture row 7: no LangChain, provider
 * swappable). Works with any `/v1/chat/completions` server: the external provider
 * chosen by the owner (Q-032), or a self-hosted vLLM/llama.cpp/Ollama.
 */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatResult {
  content: string;
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
}

export abstract class LlmClient {
  abstract readonly model: string;
  abstract chat(messages: ChatMessage[], opts?: { maxTokens?: number; temperature?: number }): Promise<ChatResult>;
}

export class OpenAiCompatibleClient extends LlmClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string | undefined,
    readonly model: string,
    private readonly timeoutMs: number,
  ) {
    super();
  }

  async chat(messages: ChatMessage[], opts: { maxTokens?: number; temperature?: number } = {}): Promise<ChatResult> {
    const res = await fetch(openAiUrl(this.baseUrl, 'chat/completions'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}) },
      body: JSON.stringify({ model: this.model, messages, temperature: opts.temperature ?? 0.2, max_tokens: opts.maxTokens ?? 900 }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`LLM returned ${res.status}`);
    const body = (await res.json()) as {
      model?: string;
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('LLM response has no content');
    return { content, model: body.model ?? this.model, promptTokens: body.usage?.prompt_tokens ?? null, completionTokens: body.usage?.completion_tokens ?? null };
  }
}
