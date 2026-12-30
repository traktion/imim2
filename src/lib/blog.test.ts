import { describe, it, expect, vi } from 'vitest';
import { articleExists, isAddress, publishBlog, saveArticle } from './blog';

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
      expect(mockFetch.mock.calls[0][0]).toBe('//v1.rest.api/archive/traktion');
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
      expect(url).toBe('//v1.rest.api/multipart/archive/traktion');
      expect(init).toMatchObject({ method: 'PUT', headers: { 'x-store-type': 'disk' } });
      const file = init.body.get('files');
      expect(file.name).toBe('hello.md');
      expect(await file.text()).toBe('# Hello');
      expect(mockFetch.mock.calls[1]).toEqual(pointerUpdate('disk'));
    });

    it('adds the images that the article uses', async () => {
      const mockFetch = vi.fn().mockResolvedValueOnce(ok({ address: ADDRESS })).mockResolvedValueOnce(ok({}));
      const images = [new File(['1'], 'used-1.png'), new File(['2'], 'removed-2.png')];
      await saveArticle('traktion', 'a', '![x](used-1.png)', images, undefined, mockFetch as any);
      expect(mockFetch.mock.calls[0][1].body.getAll('files').map((file: File) => file.name)).toEqual(['a.md', 'used-1.png']);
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
    it('sends the archive by name before the pointer, both to the network', async () => {
      const mockFetch = vi.fn().mockResolvedValueOnce(ok({ address: ADDRESS })).mockResolvedValueOnce(ok({}));
      await publishBlog('traktion', undefined, mockFetch as any);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls[0]).toEqual(['//v1.rest.api/archive/traktion', expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'x-store-type': 'network' })
      })]);
      expect(mockFetch.mock.calls[1]).toEqual(pointerUpdate('network'));
    });

    it('leaves the pointer alone when the archive is refused, or has no address', async () => {
      for (const response of [failed(503), ok({})]) {
        const mockFetch = vi.fn().mockResolvedValue(response);
        await expect(publishBlog('traktion', undefined, mockFetch as any)).rejects.toThrow('Failed to persist archive to network');
        expect(mockFetch).toHaveBeenCalledTimes(1);
      }
    });

    it('reports when the pointer is refused', async () => {
      const mockFetch = vi.fn().mockResolvedValueOnce(ok({ address: ADDRESS })).mockResolvedValueOnce(failed(400));
      await expect(publishBlog('traktion', undefined, mockFetch as any)).rejects.toThrow('Failed to update pointer (400)');
    });
  });

  it('changes nothing when the blog is opened by its address', async () => {
    const mockFetch = vi.fn();
    await expect(saveArticle(ADDRESS, 'a.md', 'a', undefined, undefined, mockFetch as any)).rejects.toThrow('opened by its name');
    await expect(publishBlog(ADDRESS, undefined, mockFetch as any)).rejects.toThrow('opened by its name');
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
