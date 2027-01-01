/**
 * AntTP's REST API. It has a host of its own, which only exists inside AntTP, so the browser must
 * use AntTP as its proxy.
 *
 * There is no scheme, so that it takes the one of the page: `anttp://` in chromium-anttp, or
 * `http://` in other browsers.
 */
export const API_BASE = '//v1.rest.api';

/** URL of an API endpoint, e.g. `apiUrl('pnr', 'traktion')`. Each segment is encoded. */
export function apiUrl(...segments: string[]): string {
  return [API_BASE, ...segments.map(encodeURIComponent)].join('/');
}

/** Why a request got no response: the user hasn't allowed IMIM yet, or has blocked it, or anything else. */
export type FailureReason = 'undecided' | 'blocked' | 'network';

export class ApiError extends Error {
  constructor(readonly reason: FailureReason, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The error for an app that isn't allowed to write. Undefined if it is, or if AntTP doesn't say. */
async function permissionError(fetchFn: typeof fetch): Promise<{ state?: string; error?: ApiError }> {
  try {
    const res = await fetchFn(apiUrl('permissions'), { headers: { 'accept': 'application/json' }, cache: 'no-store' });
    // 404 if AntTP was started without --app-permissions, or is too old to have them
    if (!res.ok) return {};
    const { origin, state } = await res.json();
    if (state === 'undecided') {
      return { state, error: new ApiError(state, `IMIM isn't allowed to write yet. Allow it when your browser asks, or with "anttp apps allow ${origin}", then try again`) };
    }
    if (state === 'blocked') {
      return { state, error: new ApiError(state, 'IMIM is blocked in AntTP, so it can\'t write. Nothing was sent') };
    }
    return { state };
  } catch {
    return {};
  }
}

/**
 * Fails if AntTP would refuse a write, to find out before a large upload is sent.
 *
 * It lists a command, which needs the same permission as a write but changes nothing. Asking for
 * `/permissions` isn't enough, as the browser only asks the user once a request was refused.
 */
export async function requirePermission(fetchFn: typeof fetch = fetch): Promise<void> {
  await apiFetch(`${apiUrl('commands')}?limit=1`, { headers: { 'accept': 'application/json' }, cache: 'no-store' }, fetchFn);
}

/** Whether AntTP only answers a request for apps that the user has allowed. */
function needsPermission(url: string, init?: RequestInit): boolean {
  return !['GET', 'HEAD'].includes(init?.method ?? 'GET') || url.startsWith(apiUrl('commands'));
}

/**
 * Calls the API. A browser gives no reason when it can't reach the API, or when AntTP or CORS refuses
 * the request, so AntTP is asked whether IMIM is allowed. Otherwise the error lists what to check.
 */
export async function apiFetch(url: string, init?: RequestInit, fetchFn: typeof fetch = fetch): Promise<Response> {
  try {
    return await fetchFn(url, init);
  } catch (e) {
    console.error(`Request to ${url} failed:`, e);
    if (needsPermission(url, init)) {
      const { state, error } = await permissionError(fetchFn);
      if (error) throw error;
      if (state === 'allowed') throw new ApiError('network', 'The connection to AntTP was lost. Try again');
    }
    const origin = typeof window === 'undefined' ? '' : ` (${window.location.origin.replace(/^anttp:/, 'http:')})`;
    throw new ApiError(
      'network',
      `Could not use the AntTP API. Check that AntTP is running, that this browser uses it as its proxy, and that this site's origin${origin} is in --cors-allowed-origins`
    );
  }
}
