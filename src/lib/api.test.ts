import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { apiFetch, apiUrl, requirePermission } from './api';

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

  describe('when a write gets no response', () => {
    const write = (permissions: () => any, url = '//v1.rest.api/pnr/a', init: RequestInit | undefined = { method: 'PATCH' }) => {
      const mock = vi.fn(async (called: string) => {
        if (called === '//v1.rest.api/permissions') return permissions();
        throw new TypeError('Failed to fetch');
      });
      return { mock, result: apiFetch(url, init, mock as any) };
    };
    const state = (state: string) => () => ({ ok: true, status: 200, json: async () => ({ origin: 'anttp://imim', state }) });

    beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });

    it('asks to allow IMIM when the user has not decided', async () => {
      await expect(write(state('undecided')).result).rejects.toMatchObject({ reason: 'undecided', message: expect.stringContaining('anttp apps allow anttp://imim') });
    });

    it('says that IMIM is blocked', async () => {
      await expect(write(state('blocked')).result).rejects.toMatchObject({ reason: 'blocked' });
    });

    it('is a network error when IMIM is allowed', async () => {
      await expect(write(state('allowed')).result).rejects.toMatchObject({ reason: 'network', message: expect.stringContaining('Try again') });
    });

    it('lists what to check when AntTP has no permissions, or can not be reached', async () => {
      for (const permissions of [() => ({ ok: false, status: 404 }), () => { throw new TypeError('Failed to fetch'); }]) {
        await expect(write(permissions).result).rejects.toMatchObject({ reason: 'network', message: expect.stringContaining('--cors-allowed-origins') });
      }
    });

    it('also checks for commands, but not for other reads, as they need no permission', async () => {
      await expect(write(state('undecided'), '//v1.rest.api/commands/1', {}).result).rejects.toMatchObject({ reason: 'undecided' });
      const read = write(state('undecided'), '//v1.rest.api/pnr/a', {});
      await expect(read.result).rejects.toMatchObject({ reason: 'network' });
      expect(read.mock).toHaveBeenCalledTimes(1);
    });

    it('can be checked before a write, with a request that is refused, as the browser only asks the user then', async () => {
      const refused = vi.fn(async (url: string) => {
        if (url === '//v1.rest.api/permissions') return state('undecided')();
        throw new TypeError('Failed to fetch');
      });
      await expect(requirePermission(refused as any)).rejects.toMatchObject({ reason: 'undecided' });
      expect(refused.mock.calls[0][0]).toBe('//v1.rest.api/commands?limit=1');
      await expect(requirePermission(vi.fn().mockResolvedValue({ ok: true, status: 200 }) as any)).resolves.toBeUndefined();
    });
  });
});
