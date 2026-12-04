const BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api/v1'
const TOKEN_KEY = 'prospectai.token'

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
}

export interface FieldIssue { path: string; message: string }

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message)
    this.name = 'ApiError'
  }
  /** Field-level validation messages keyed by field path. */
  get fieldErrors(): Record<string, string> {
    if (!Array.isArray(this.details)) return {}
    return Object.fromEntries((this.details as FieldIssue[]).filter((d) => d?.path).map((d) => [d.path, d.message]))
  }
}

export const AUTH_EXPIRED_EVENT = 'prospectai:auth-expired'

interface Options { method?: string; json?: unknown; form?: FormData; signal?: AbortSignal }

async function raw(path: string, { method = 'GET', json, form, signal }: Options = {}): Promise<Response> {
  const headers: Record<string, string> = {}
  const token = tokenStore.get()
  if (token) headers.Authorization = `Bearer ${token}`
  let body: BodyInit | undefined
  if (form) body = form
  else if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json) }
  let res: Response
  try {
    res = await fetch(`${BASE}${path}`, { method, headers, body, signal })
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach the server. Check your connection and try again.')
  }
  if (!res.ok) {
    let payload: { error?: { code?: string; message?: string; details?: unknown } } = {}
    try { payload = await res.json() } catch { /* non-JSON error body */ }
    if (res.status === 401 && path !== '/auth/login') {
      tokenStore.clear()
      window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT))
    }
    throw new ApiError(res.status, payload.error?.code ?? 'HTTP_ERROR', payload.error?.message ?? `Request failed (${res.status})`, payload.error?.details)
  }
  return res
}

export async function api<T>(path: string, opts?: Options): Promise<T> {
  const res = await raw(path, opts)
  if (res.status === 204) return undefined as T
  return ((await res.json()) as { data: T }).data
}

/** Paged list endpoints also return `meta`. */
export async function apiPaged<T>(path: string): Promise<{ data: T[]; meta: { page: number; pageSize: number; total: number } }> {
  return (await raw(path)).json()
}

export async function apiBlob(path: string): Promise<Blob> {
  return (await raw(path)).blob()
}
