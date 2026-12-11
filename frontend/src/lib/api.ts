/** Thin fetch wrapper for the same-origin FastAPI backend under /api. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Structured `detail` when the API sent an object instead of a string. */
    public detail?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    credentials: "same-origin",
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (!res.ok) {
    let message = res.statusText;
    let detail: Record<string, unknown> | undefined;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") message = body.detail;
      else if (body?.detail && typeof body.detail === "object" && !Array.isArray(body.detail)) {
        detail = body.detail;
        if (typeof detail?.message === "string") message = detail.message;
      } else if (Array.isArray(body?.detail) && body.detail[0]?.msg) {
        message = String(body.detail[0].msg); // FastAPI validation error
      }
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(res.status, message, detail);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}
