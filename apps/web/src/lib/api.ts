export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(
  /\/+$/,
  '',
);

function buildUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${API_BASE}${path}`;
}

// Keep short-lived access token strictly in memory (never in localStorage).
// Refresh tokens live exclusively in HttpOnly Secure cookies managed by the API.
let accessTokenMemory: string | null = null;

// Proactively scrub any legacy localStorage tokens left from older builds.
try {
  localStorage.removeItem('poscloud_access_token');
  localStorage.removeItem('poscloud_refresh_token');
} catch {
  // ignore storage access errors
}

export function getAccessToken(): string | null {
  return accessTokenMemory;
}

export function setAccessToken(accessToken: string): void {
  accessTokenMemory = accessToken;
}

export function clearTokens(): void {
  accessTokenMemory = null;
  try {
    localStorage.removeItem('poscloud_access_token');
    localStorage.removeItem('poscloud_refresh_token');
  } catch {
    // ignore storage access errors
  }
}

let refreshPromise: Promise<boolean> | null = null;

export async function tryRefreshToken(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await fetch(buildUrl('/api/auth/refresh'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: '{}',
      });
      if (!res.ok) {
        clearTokens();
        return false;
      }
      const data = (await res.json()) as { accessToken?: string };
      if (data.accessToken) {
        setAccessToken(data.accessToken);
        return true;
      }
      clearTokens();
      return false;
    } catch {
      return false;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  idempotencyKey?: string;
  skipAuthRetry?: boolean;
}

export async function apiRequest<T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const token = getAccessToken();
  const headers: Record<string, string> = {
    ...(options.headers ?? {}),
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  const res = await fetch(buildUrl(path), {
    method: options.method ?? 'GET',
    headers,
    credentials: 'include',
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (
    res.status === 401 &&
    !options.skipAuthRetry &&
    !path.startsWith('/api/auth/login') &&
    !path.startsWith('/api/auth/refresh')
  ) {
    const refreshed = await tryRefreshToken();
    if (refreshed) {
      return apiRequest<T>(path, { ...options, skipAuthRetry: true });
    }
    window.dispatchEvent(new Event('poscloud:session-expired'));
  }

  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = {};
    }
  }

  if (!res.ok) {
    const errObj = (json.error ?? {}) as {
      code?: string;
      message?: string;
      details?: unknown;
    };
    throw new ApiError(
      res.status,
      errObj.code ?? 'REQUEST_FAILED',
      errObj.message ?? `Error HTTP ${res.status}`,
      errObj.details,
    );
  }

  return json as T;
}

export async function downloadCsv(
  path: string,
  filename: string,
  skipAuthRetry = false,
): Promise<void> {
  const token = getAccessToken();
  const res = await fetch(buildUrl(path), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    credentials: 'include',
  });
  if (res.status === 401 && !skipAuthRetry) {
    const refreshed = await tryRefreshToken();
    if (refreshed) {
      return downloadCsv(path, filename, true);
    }
    window.dispatchEvent(new Event('poscloud:session-expired'));
  }
  if (!res.ok) {
    throw new ApiError(
      res.status,
      'EXPORT_FAILED',
      'No se pudo exportar el archivo CSV.',
    );
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
