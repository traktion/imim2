import { ApiError, apiFetch, apiUrl, requirePermission } from './api';
import { describeProgress, followCommands, type Outcome } from './commands';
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
  const res = await apiFetch(apiUrl('archives', name), { headers: { 'accept': 'application/json' } }, fetchFn);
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

  const used = media.filter((file) => markdown.includes(file.name));
  // a browser may send all of an upload before it tells that it was refused
  if (used.length > 0) await requirePermission(fetchFn);

  onStatus('Uploading article...');
  const body = new FormData();
  body.append('files', new File([markdown], fileName, { type: 'text/markdown' }), fileName);
  for (const file of used) body.append('files', file, file.name);
  const res = await apiFetch(apiUrl('multipart', 'archives', name), {
    method: 'PUT',
    headers: { 'accept': 'application/json', 'x-store-type': 'disk' },
    body
  }, fetchFn);
  const { address } = await uploadedArchive(res, 'Failed to upload article');

  onStatus('Updating pointer...');
  await updatePointer(name, address, 'disk', fetchFn);
}

/** What publishing is doing: `upload` sends the content, then `switch` makes it visible to others. */
export interface PublishStatus {
  step: 'upload' | 'switch';
  message: string;
  /** Part of the step that is done, from 0 to 1. Not set when it can't be measured. */
  done?: number;
}

/** Whether a blog was published. `unknown` has a message for the user. */
export type PublishOutcome = { state: 'published' } | { state: 'unknown'; message: string };

/**
 * Sends a blog to the network: its archive first, then the name that leads to it. The name is only
 * sent once the archive is stored, so that it never leads to data that isn't there.
 */
export async function publishBlog(
  name: string,
  onStatus: (status: PublishStatus) => void = () => {},
  fetchFn: typeof fetch = fetch
): Promise<PublishOutcome> {
  requireName(name);

  async function follow(step: PublishStatus['step'], ids: string[] | undefined): Promise<Outcome> {
    onStatus({ step, message: 'queued' });
    // versions of AntTP that give no commands can't tell whether a write was stored
    if (!ids) return { state: 'unknown', error: 'this version of AntTP doesn\'t show the progress of writes' };
    return followCommands(ids, (progress) => onStatus({
      step,
      message: describeProgress(progress),
      // it takes a while until the first chunk is stored, which shouldn't look as if nothing happens
      done: progress.stored && progress.total ? progress.stored / progress.total : undefined
    }), fetchFn);
  }

  onStatus({ step: 'upload', message: 'sending to AntTP' });
  const before = await currentAddress(name, fetchFn);
  const res = await apiFetch(apiUrl('archives', name), {
    method: 'POST',
    headers: { 'accept': 'application/json', 'x-store-type': 'network' }
  }, fetchFn);
  const { address, commandIds } = await uploadedArchive(res, 'Failed to persist archive to network');
  const archive = await follow('upload', commandIds);
  if (archive.state === 'failed') throw new Error(`The new content did not reach the network, so others still see the previous version of the blog: ${archive.error}`);
  if (archive.state !== 'stored') {
    return { state: 'unknown', message: `It isn't known whether the new content reached the network${reason(archive)}. Others still see the previous version of the blog, so publish it again later.` };
  }

  // an article may have been saved in the meantime, which the name would no longer lead to
  let after: string | undefined;
  try {
    after = await currentAddress(name, fetchFn);
  } catch (e) {
    const message = `The new content is on the network, but others still see the previous version, as it could not be checked whether the blog was changed in the meantime. Publish it again. ${(e as Error).message}`;
    throw e instanceof ApiError ? new ApiError(e.reason, message) : new Error(message);
  }
  if (after !== before) {
    throw new Error('The blog was changed while it was being published, so others still see the previous version. Publish it again');
  }

  onStatus({ step: 'switch', message: 'sending to AntTP' });
  const pointer = await follow('switch', await updatePointer(name, address, 'network', fetchFn));
  if (pointer.state === 'failed') throw new Error(`The new content is on the network, but the blog could not be switched to it, so others still see the previous version: ${pointer.error}`);
  if (pointer.state !== 'stored') {
    return { state: 'unknown', message: `The new content is on the network, but it isn't known whether others can see it yet${reason(pointer)}. Check the blog later, before you publish it again.` };
  }
  return { state: 'published' };
}

function reason(outcome: Outcome): string {
  return 'error' in outcome ? ` (${outcome.error})` : '';
}

function requireName(name: string) {
  if (isAddress(name)) {
    throw new Error('A blog can only be changed when it is opened by its name, not by its address');
  }
}

async function uploadedArchive(res: Response, error: string): Promise<{ address: string; commandIds?: string[] }> {
  if (!res.ok) throw new Error(`${error} (${res.status})`);
  const { address, command_ids } = await res.json();
  if (!address) throw new Error(`${error}: AntTP gave no address`);
  return { address, commandIds: command_ids };
}

/** Where the bare name leads for now. Undefined if it has no address. */
async function currentAddress(name: string, fetchFn: typeof fetch): Promise<string | undefined> {
  const res = await apiFetch(apiUrl('pnr', name), { headers: { 'accept': 'application/json' } }, fetchFn);
  // not the same as no address, or the blog would seem to have changed
  if (!res.ok) throw new Error(`Failed to look up the blog (${res.status})`);
  return (await res.json()).records?.['']?.address;
}

/**
 * Points the bare name at an archive. The other records of its PNR are kept, and whether it is signed.
 * Gives the commands that send it to the network.
 */
async function updatePointer(name: string, address: string, storeType: StoreType, fetchFn: typeof fetch): Promise<string[] | undefined> {
  const res = await apiFetch(apiUrl('pnr', name), {
    method: 'PATCH',
    headers: { 'accept': 'application/json', 'content-type': 'application/json', 'x-store-type': storeType },
    body: JSON.stringify({ name, records: { '': { address, record_type: 'A', ttl: RECORD_TTL } } })
  }, fetchFn);
  if (!res.ok) throw new Error(`Failed to update pointer (${res.status})`);
  return (await res.json()).command_ids;
}
