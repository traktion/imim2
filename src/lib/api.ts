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

/**
 * Calls the API. A browser gives no reason when it can't reach the API or CORS blocks the response,
 * so the error lists what to check.
 */
export async function apiFetch(url: string, init?: RequestInit, fetchFn: typeof fetch = fetch): Promise<Response> {
  try {
    return await fetchFn(url, init);
  } catch (e) {
    console.error(`Request to ${url} failed:`, e);
    const origin = typeof window === 'undefined' ? '' : ` (${window.location.origin.replace(/^anttp:/, 'http:')})`;
    throw new Error(
      `Could not use the AntTP API. Check that AntTP is running, that this browser uses it as its proxy, and that this site's origin${origin} is in --cors-allowed-origins`
    );
  }
}
