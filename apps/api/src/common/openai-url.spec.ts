import { describe, expect, it } from 'vitest';
import { openAiUrl } from './openai-url.js';

describe('openAiUrl', () => {
  it('works with and without the version in the base URL', () => {
    expect(openAiUrl('https://api.example/v1', 'chat/completions')).toBe('https://api.example/v1/chat/completions');
    expect(openAiUrl('https://api.example/v1/', 'embeddings')).toBe('https://api.example/v1/embeddings');
    expect(openAiUrl('http://llm:8000', 'chat/completions')).toBe('http://llm:8000/v1/chat/completions');
  });
});
