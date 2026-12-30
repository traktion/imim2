import { apiFetch, apiUrl } from './api';
import { articleFileName } from './files';

/** Seconds that AntTP caches where a blog's name leads. */
const RECORD_TTL = 60;

type StoreType = 'disk' | 'network';

/** Whether this is the address of a blog, rather than its name. PNR names have at most 63 characters. */
export function isAddress(value: string): boolean {
  return /^[0-9a-f]{64}$/i.test(value);
}

/** Whether a blog already has an article that would be replaced by one with this title. */
export async function articleExists(name: string, title: string, fetchFn: typeof fetch = fetch): Promise<boolean> {
  requireName(name);
  const fileName = articleFileName(title);
  const res = await apiFetch(apiUrl('archive', name), { headers: { 'accept': 'application/json' } }, fetchFn);
  if (!res.ok) throw new Error(`Failed to check for an article with this name (${res.status})`);
  const { items } = await res.json();
  if (!Array.isArray(items)) throw new Error('Failed to check for an article with this name: AntTP gave no list of files');
  return items.some((item: { path: string }) => item.path === fileName);
}

/**
 * Adds an article to a blog, or replaces it, and points the blog's name at the result. The file name
 * is made from the title. Only the images and videos that the article uses are added, next to it.
 * This is only stored by the local AntTP, until the blog is published.
 */
export async function saveArticle(
  name: string,
  title: string,
  markdown: string,
  media: File[] = [],
  onStatus: (status: string) => void = () => {},
  fetchFn: typeof fetch = fetch
): Promise<void> {
  requireName(name);
  const fileName = articleFileName(title);

  onStatus('Uploading article...');
  const body = new FormData();
  body.append('files', new File([markdown], fileName, { type: 'text/markdown' }), fileName);
  for (const file of media.filter((file) => markdown.includes(file.name))) body.append('files', file, file.name);
  const res = await apiFetch(apiUrl('multipart', 'archive', name), {
    method: 'PUT',
    headers: { 'accept': 'application/json', 'x-store-type': 'disk' },
    body
  }, fetchFn);
  const address = await archiveAddress(res, 'Failed to upload article');

  onStatus('Updating pointer...');
  await updatePointer(name, address, 'disk', fetchFn);
}

/** Sends a blog to the network: its archive first, then the name that leads to it. */
export async function publishBlog(
  name: string,
  onStatus: (status: string) => void = () => {},
  fetchFn: typeof fetch = fetch
): Promise<void> {
  requireName(name);

  onStatus('Persisting archive to network...');
  const res = await apiFetch(apiUrl('archive', name), {
    method: 'POST',
    headers: { 'accept': 'application/json', 'x-store-type': 'network' }
  }, fetchFn);
  const address = await archiveAddress(res, 'Failed to persist archive to network');

  onStatus('Persisting pointer to network...');
  await updatePointer(name, address, 'network', fetchFn);
}

function requireName(name: string) {
  if (isAddress(name)) {
    throw new Error('A blog can only be changed when it is opened by its name, not by its address');
  }
}

async function archiveAddress(res: Response, error: string): Promise<string> {
  if (!res.ok) throw new Error(`${error} (${res.status})`);
  const { address } = await res.json();
  if (!address) throw new Error(`${error}: AntTP gave no address`);
  return address;
}

/** Points the bare name at an archive. The other records of its PNR are kept, and whether it is signed. */
async function updatePointer(name: string, address: string, storeType: StoreType, fetchFn: typeof fetch) {
  const res = await apiFetch(apiUrl('pnr', name), {
    method: 'PATCH',
    headers: { 'accept': 'application/json', 'content-type': 'application/json', 'x-store-type': storeType },
    body: JSON.stringify({ name, records: { '': { address, record_type: 'A', ttl: RECORD_TTL } } })
  }, fetchFn);
  if (!res.ok) throw new Error(`Failed to update pointer (${res.status})`);
}
