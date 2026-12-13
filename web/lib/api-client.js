import { browserApiBaseUrl } from './api.js';

export const unreachableMessage = 'Could not reach the API. Check your connection, the API URL, CORS_ALLOWED_ORIGINS and browser TLS trust.';

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

// A browser call to the API as the signed-in user. `path` is relative to the API ("/invoices/3") or a full URL.
// Resolves to the parsed JSON body (null if there is none) and throws an ApiError whose message is safe to show:
// the API's own error, or `${failure} (status)` when it sent none.
export async function apiRequest(path, { method = 'GET', body, failure = 'Request failed', signal } = {}) {
  let response;
  try {
    response = await fetch(path.startsWith('/') ? `${browserApiBaseUrl}${path}` : path, {
      method,
      credentials: 'include',
      signal,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    });
  } catch (cause) {
    if (cause.name === 'AbortError') throw cause;
    throw new ApiError(unreachableMessage);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(data?.error || `${failure} (${response.status})`, response.status);
  return data;
}
