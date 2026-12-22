import { afterEach, describe, it, expect, vi } from 'vitest';
import { apiFetch, apiUrl } from './api';

describe('api', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('builds scheme-relative URLs on the API host', () => {
    expect(apiUrl('pnr', 'traktion')).toBe('//v1.rest.api/pnr/traktion');
    expect(new URL(apiUrl('pnr', 'traktion'), 'http://imim/blog/traktion').href).toBe('http://v1.rest.api/pnr/traktion');
  });

  it('encodes each segment', () => {
    expect(apiUrl('pnr', 'a/b?c')).toBe('//v1.rest.api/pnr/a%2Fb%3Fc');
  });

  it('returns the response, including errors from the API', async () => {
    const response = { ok: false, status: 404 };
    const mockFetch = vi.fn().mockResolvedValue(response);
    const init = { method: 'PUT' };
    expect(await apiFetch('//v1.rest.api/pnr/a', init, mockFetch as any)).toBe(response);
    expect(mockFetch).toHaveBeenCalledWith('//v1.rest.api/pnr/a', init);
  });

  it('explains what to check when the request is blocked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('window', { location: { origin: 'anttp://imim' } });
    const mockFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(apiFetch('//v1.rest.api/pnr/a', undefined, mockFetch as any))
      .rejects.toThrow(/\(http:\/\/imim\) is in --cors-allowed-origins/);
  });
});
