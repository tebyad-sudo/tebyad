import { ApiError } from "@/lib/api";

/** multipart upload to the API (fetch sets the boundary itself). */
export async function upload<T>(path: string, form: FormData, method: "POST" | "PUT" = "POST"): Promise<T> {
  const res = await fetch(`/api${path}`, { method, body: form, credentials: "include" });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(res.status, String(body.code ?? "UNKNOWN"), typeof body.message === "string" ? body.message : "بارگذاری انجام نشد", body);
  return body as T;
}
