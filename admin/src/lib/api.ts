import 'server-only';

const API_URL = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly issues: Array<{ path: string; message: string }> = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function adminKey(): string {
  const key = process.env.ADMIN_API_KEY;
  if (!key) throw new Error('ADMIN_API_KEY is not set for the admin panel');
  return key;
}

async function request<T>(path: string, init: RequestInit & { headers?: Record<string, string> }): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000), ...init });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body?.message ?? `Request failed with ${res.status}`, Array.isArray(body?.issues) ? body.issues : []);
  return body as T;
}

/** Moderation API, called only from this server with the shared admin key. Never sent to the browser. */
export function adminGet<T>(path: string, query: Record<string, string | number | undefined> = {}): Promise<T> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') params.set(key, String(value));
  const qs = params.toString();
  return request<T>(`/v1/admin${path}${qs ? `?${qs}` : ''}`, { headers: { accept: 'application/json', 'x-admin-key': adminKey() } });
}

/** A change made by an admin. `actor` is their email, written to the activity log. */
export function adminSend<T = void>(method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body: unknown, actor: string): Promise<T> {
  const headers: Record<string, string> = { 'x-admin-key': adminKey(), 'x-admin-actor': actor };
  if (body !== undefined) headers['content-type'] = 'application/json';
  return request<T>(`/v1/admin${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

/** Account endpoints, used for signing admins in with their own Accelfied account. */
export function accountRequest<T>(path: string, init: { method?: string; token?: string; body?: unknown; clientIp?: string } = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.clientIp) headers['x-forwarded-for'] = init.clientIp;
  return request<T>(`/v1${path}`, { method: init.method ?? 'GET', headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
}
