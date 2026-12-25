/**
 * Endpoint of an OpenAI-compatible server. Providers document their base URL with the
 * version (`https://api.example/v1`), self-hosted servers usually without; both work.
 */
export function openAiUrl(baseUrl: string, path: 'chat/completions' | 'embeddings'): string {
  const base = baseUrl.replace(/\/+$/, '');
  return `${/\/v\d+$/.test(base) ? base : `${base}/v1`}/${path}`;
}
