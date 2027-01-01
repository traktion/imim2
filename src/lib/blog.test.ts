import { describe, it, expect, vi } from 'vitest';
import { articleExists, isAddress, publishBlog, saveArticle, type PublishStatus } from './blog';

const ADDRESS = 'ab'.repeat(32);
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const failed = (status: number) => ({ ok: false, status });

function pointerUpdate(storeType: string) {
  return ['//v1.rest.api/pnr/traktion', expect.objectContaining({
    method: 'PATCH',
    headers: expect.objectContaining({ 'x-store-type': storeType }),
    body: JSON.stringify({ name: 'traktion', records: { '': { address: ADDRESS, record_type: 'A', ttl: 60 } } })
  })];
}

describe('blog', () => {
  it('tells addresses from names', () => {
    expect(isAddress(ADDRESS)).toBe(true);
    expect(isAddress('traktion')).toBe(false);
    expect(isAddress('ab'.repeat(31))).toBe(false);
  });

  describe('articleExists', () => {
    const listing = ok({ items: [{ path: 'my-trip.md' }, { path: 'notes/' }] });

    it('finds an article whose name gives the same file', async () => {
      const mockFetch = vi.fn().mockResolvedValue(listing);
      expect(await articleExists('traktion', 'My trip!', mockFetch as any)).toBe(true);
      expect(await articleExists('traktion', 'My trips', mockFetch as any)).toBe(false);
      expect(mockFetch.mock.calls[0][0]).toBe('//v1.rest.api/archives/traktion');
    });

    it("fails if it can't tell", async () => {
      for (const response of [failed(500), ok({})]) {
        await expect(articleExists('traktion', 'a', vi.fn().mockResolvedValue(response) as any)).rejects.toThrow('Failed to check');
      }
    });
  });

  describe('saveArticle', () => {
    it('adds the article by name, then updates the pointer, both locally', async () => {
      const mockFetch = vi.fn().mockResolvedValueOnce(ok({ address: ADDRESS })).mockResolvedValueOnce(ok({}));
      await saveArticle('traktion', 'Hello', '# Hello', undefined, undefined, mockFetch as any);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe('//v1.rest.api/multipart/archives/traktion');
      expect(init).toMatchObject({ method: 'PUT', headers: { 'x-store-type': 'disk' } });
      const file = init.body.get('files');
      expect(file.name).toBe('hello.md');
      expect(await file.text()).toBe('# Hello');
      expect(mockFetch.mock.calls[1]).toEqual(pointerUpdate('disk'));
    });

    it('adds the images that the article uses', async () => {
      const mockFetch = vi.fn().mockResolvedValueOnce(ok({ commands: [] })).mockResolvedValueOnce(ok({ address: ADDRESS })).mockResolvedValueOnce(ok({}));
      const images = [new File(['1'], 'used-1.png'), new File(['2'], 'removed-2.png')];
      await saveArticle('traktion', 'a', '![x](used-1.png)', images, undefined, mockFetch as any);
      expect(mockFetch.mock.calls[1][1].body.getAll('files').map((file: File) => file.name)).toEqual(['a.md', 'used-1.png']);
    });

    it('uploads no images when IMIM is not allowed', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const mockFetch = vi.fn(async (url: string) => {
        if (url.endsWith('/permissions')) return ok({ origin: 'anttp://imim', state: 'undecided' });
        throw new TypeError('Failed to fetch');
      });
      await expect(saveArticle('traktion', 'a', '![x](used-1.png)', [new File(['1'], 'used-1.png')], undefined, mockFetch as any))
        .rejects.toMatchObject({ reason: 'undecided' });
      expect(mockFetch.mock.calls.map(([url]) => url)).toEqual(['//v1.rest.api/commands?limit=1', '//v1.rest.api/permissions']);
    });

    it('uploads nothing without a usable name', async () => {
      const mockFetch = vi.fn();
      await expect(saveArticle('traktion', '!', 'a', undefined, undefined, mockFetch as any)).rejects.toThrow('needs a letter');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('leaves the pointer alone when the upload fails', async () => {
      const mockFetch = vi.fn().mockResolvedValue(failed(500));
      await expect(saveArticle('traktion', 'a.md', 'a', undefined, undefined, mockFetch as any)).rejects.toThrow('Failed to upload article (500)');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('publishBlog', () => {
    /** AntTP that queues the archive as command `1`, and the pointer as command `2`. */
    function anttp(options: { archive?: any; pointer?: any; commands?: Record<string, any>; addresses?: string[]; lookups?: any[] } = {}) {
      const addresses = [...(options.addresses ?? [ADDRESS])];
      return vi.fn(async (url: string, init: any = {}) => {
        if (url.includes('/commands/')) return options.commands?.[url.split('/').pop()!] ?? ok({ state: 'COMPLETED' });
        if (init.method === 'POST') return options.archive ?? ok({ address: ADDRESS, command_ids: ['1'] });
        if (init.method === 'PATCH') return options.pointer ?? ok({ command_ids: ['2'] });
        if (options.lookups?.length) return options.lookups.shift();
        return ok({ records: { '': { address: addresses.length > 1 ? addresses.shift() : addresses[0] } } });
      });
    }
    const requests = (mock: any) => mock.mock.calls.map(([url, init]: any) => `${init?.method ?? 'GET'} ${url.replace('//v1.rest.api', '')}`);
    const publish = (mock: any, onStatus?: (status: PublishStatus) => void) => publishBlog('traktion', onStatus, mock);

    it('sends the pointer once the archive is stored, both to the network', async () => {
      const mock = anttp();
      const statuses: PublishStatus[] = [];
      expect(await publish(mock, (status) => statuses.push(status))).toEqual({ state: 'published' });

      expect(requests(mock)).toEqual([
        'GET /pnr/traktion', 'POST /archives/traktion', 'GET /commands/1', 'GET /pnr/traktion', 'PATCH /pnr/traktion', 'GET /commands/2'
      ]);
      expect(mock.mock.calls[1][1].headers).toMatchObject({ 'x-store-type': 'network' });
      expect(mock.mock.calls[4]).toEqual(pointerUpdate('network'));
      expect(statuses).toContainEqual({ step: 'upload', message: 'queued' });
      expect(statuses).toContainEqual({ step: 'switch', message: 'queued' });
    });

    it('tells how much is uploaded once a chunk is stored', async () => {
      const states = [0, 1].map((stored) => ({ state: 'RUNNING', stage: 'STORING', progress: { stored, total: 4 } }));
      const statuses: PublishStatus[] = [];
      const json = async () => states.shift() ?? { state: 'COMPLETED' };
      await publish(anttp({ commands: { 1: { ok: true, status: 200, json } } }), (status) => statuses.push(status));
      expect(statuses.filter(({ message }) => message.startsWith('storing')).map(({ step, done }) => [step, done])).toEqual([['upload', undefined], ['upload', 0.25]]);
    });

    it('leaves the pointer alone when the archive is refused, or has no address', async () => {
      for (const archive of [failed(503), ok({})]) {
        const mock = anttp({ archive });
        await expect(publish(mock)).rejects.toThrow('Failed to persist archive to network');
        expect(requests(mock)).not.toContain('PATCH /pnr/traktion');
      }
    });

    it('leaves the pointer alone when the archive does not reach the network', async () => {
      const mock = anttp({ commands: { 1: ok({ state: 'FAILED', error: { message: 'no funds' } }) } });
      await expect(publish(mock)).rejects.toThrow('no funds');
      expect(requests(mock)).not.toContain('PATCH /pnr/traktion');
    });

    it('leaves the pointer alone when it is not known whether the archive is stored', async () => {
      for (const options of [{ commands: { 1: failed(404) } }, { archive: ok({ address: ADDRESS }) }]) {
        const mock = anttp(options);
        expect(await publish(mock)).toEqual({ state: 'unknown', message: expect.stringContaining('still see the previous version') });
        expect(requests(mock)).not.toContain('PATCH /pnr/traktion');
      }
    });

    it('leaves the pointer alone when the blog was changed in the meantime', async () => {
      const mock = anttp({ addresses: [ADDRESS, 'cd'.repeat(32)] });
      await expect(publish(mock)).rejects.toThrow('changed while it was being published');
      expect(requests(mock)).not.toContain('PATCH /pnr/traktion');
    });

    it('does not take a failed lookup for a change, or for no change', async () => {
      const found = ok({ records: { '': { address: ADDRESS } } });
      const before = anttp({ lookups: [failed(502)] });
      await expect(publish(before)).rejects.toThrow('Failed to look up the blog (502)');
      expect(requests(before)).toEqual(['GET /pnr/traktion']);

      const after = anttp({ lookups: [found, failed(502)] });
      await expect(publish(after)).rejects.toThrow(/content is on the network.*could not be checked.*502/);
      expect(requests(after)).not.toContain('PATCH /pnr/traktion');
    });

    it('reports when the pointer is refused, fails, or is not known', async () => {
      await expect(publish(anttp({ pointer: failed(400) }))).rejects.toThrow('Failed to update pointer (400)');
      await expect(publish(anttp({ commands: { 2: ok({ state: 'FAILED', error: { message: 'too old' } }) } }))).rejects.toThrow('too old');
      expect(await publish(anttp({ commands: { 2: failed(404) } }))).toMatchObject({ state: 'unknown' });
    });
  });

  it('changes nothing when the blog is opened by its address', async () => {
    const mockFetch = vi.fn();
    await expect(saveArticle(ADDRESS, 'a.md', 'a', undefined, undefined, mockFetch as any)).rejects.toThrow('opened by its name');
    await expect(publishBlog(ADDRESS, undefined, mockFetch as any)).rejects.toThrow('opened by its name');
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
