export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
  get authExpired() { return this.status === 401 || this.status === 403; }
}

export class SignInRequired extends HttpError {
  constructor() { super(401, "Sign in to ToddlerBox again."); }
}

// Never forward private API requests through an Access login redirect.
export async function request(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(path, {
    signal: AbortSignal.timeout(30000), ...init, cache: "no-store", redirect: "manual",
  });
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400))
    throw new SignInRequired();
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (response.status === 401 && !body?.error) throw new SignInRequired();
    throw new HttpError(response.status, body?.error || "Request failed (" + response.status + ")");
  }
  return response;
}

export async function requestJson<T>(path: string): Promise<T> {
  return (await request(path)).json();
}

export async function listPaginated<T>(path: string, fetcher = request): Promise<T[]> {
  const items: T[] = [];
  const seen = new Set<string>();
  let cursor = "";
  do {
    const url = path + (cursor ? "?cursor=" + encodeURIComponent(cursor) : "");
    const page = await (await fetcher(url)).json();
    items.push(...page.items);
    cursor = page.cursor;
    if (cursor && seen.has(cursor)) throw Error("Repeated listing cursor");
    seen.add(cursor);
  } while (cursor);
  return items;
}
