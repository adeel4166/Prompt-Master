/**
 * Typed client-side API persistence helpers for Phase 0 Route Handlers (`/api/*`).
 * Always uses same-origin cookies (`credentials: "same-origin"`).
 * Never sends workspace_id from the client — the server extracts workspace_id from the verified session.
 */

export async function apiRequest<T = unknown>(
  url: string,
  options?: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown }
): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
  try {
    const res = await fetch(url, {
      method: options?.method ?? "GET",
      credentials: "same-origin",
      headers: options?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const json = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      return { ok: false, status: res.status, error: json.error ?? `Request failed (${res.status})` };
    }
    return { ok: true, status: res.status, data: json };
  } catch (err) {
    return { ok: false, status: 0, error: (err as Error).message };
  }
}

/**
 * Fire-and-forget optimistic persistence sync that logs unexpected failures without breaking UI flows.
 */
export function persistAsync(
  url: string,
  options: { method: "POST" | "PATCH" | "DELETE"; body?: unknown },
  onError?: (message: string) => void
): void {
  if (typeof window === "undefined") return;
  void apiRequest(url, options).then((res) => {
    if (!res.ok && onError) {
      onError(res.error ?? "Failed to sync with server");
    }
  });
}
