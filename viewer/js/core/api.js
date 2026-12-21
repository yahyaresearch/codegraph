// Centralized HTTP client with timeout, 401 redirect hook, 403 friendly errors, and request ID tracking.

let onUnauthorizedHandler = null;
let onForbiddenHandler = null;

export class ApiError extends Error {
  constructor(status, code, message, requestId = '', errors = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.errors = errors;
  }
}

export function configureApiHandlers({ onUnauthorized, onForbidden } = {}) {
  if (typeof onUnauthorized === 'function') onUnauthorizedHandler = onUnauthorized;
  if (typeof onForbidden === 'function') onForbiddenHandler = onForbidden;
}

export async function apiRequest(path, options = {}) {
  const timeoutMs = options.timeoutMs ?? 20_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers = { ...(options.headers || {}) };
  let body = options.body;
  if (body !== undefined && body !== null && typeof body === 'object' && !(body instanceof FormData) && !(body instanceof Blob)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }

  try {
    const res = await fetch(path, {
      method: options.method || 'GET',
      credentials: 'same-origin',
      headers,
      body,
      signal: controller.signal,
    });

    if (options.responseType === 'blob') {
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new ApiError(res.status, 'REQUEST_FAILED', text || `Request failed (${res.status}).`);
      }
      return {
        blob: await res.blob(),
        disposition: res.headers.get('Content-Disposition') || '',
      };
    }

    const requestId = res.headers.get('X-Request-Id') || '';
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      const code = data?.code || `HTTP_${res.status}`;
      const message =
        res.status === 403
          ? data?.message || 'You do not have permission to perform this action.'
          : data?.message || data?.error || `Request failed with status ${res.status}.`;
      const err = new ApiError(res.status, code, message, data?.requestId || requestId, data?.errors || []);

      if (res.status === 401 && !options.skipAuthRedirect && onUnauthorizedHandler) {
        onUnauthorizedHandler(err);
      }
      if (res.status === 403 && !options.silentForbidden && onForbiddenHandler) {
        onForbiddenHandler(err);
      }
      throw err;
    }

    return data;
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new ApiError(408, 'TIMEOUT', 'The request timed out. Please try again.');
    }
    if (err instanceof ApiError) throw err;
    throw new ApiError(0, 'NETWORK_ERROR', err?.message || 'Network error. Is CodeGraph running?');
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  get: (path, opts) => apiRequest(path, { ...opts, method: 'GET' }),
  post: (path, body, opts) => apiRequest(path, { ...opts, method: 'POST', body }),
  put: (path, body, opts) => apiRequest(path, { ...opts, method: 'PUT', body }),
  patch: (path, body, opts) => apiRequest(path, { ...opts, method: 'PATCH', body }),
  del: (path, opts) => apiRequest(path, { ...opts, method: 'DELETE' }),
  download: (path, body, opts) =>
    apiRequest(path, { ...opts, method: body ? 'POST' : 'GET', body, responseType: 'blob' }),
};

