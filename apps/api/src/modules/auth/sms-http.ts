/** Small form-POST helper shared by the Iranian SMS adapters. Never logs the URL (it can hold the API key). */
export async function postForm(url: string, form: Record<string, string>, timeoutMs: number): Promise<{ status: number; json: unknown }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', Accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // keep null; callers treat it as a failure
  }
  return { status: res.status, json };
}
