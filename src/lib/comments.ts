import { Marked } from 'marked';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
import { apiFetch, apiUrl } from './api';
import { isAddress } from './blog';

/** Longest text of a comment, in characters. Longer ones are not shown. */
export const MAX_COMMENT_LENGTH = 5000;
/** Zones that are read at the same time. */
const BATCH_SIZE = 4;
/** Numbers that must be free in a row to be the end of a thread, so that one failed upload doesn't end it. */
const END_GAP = 3;
/** Most zones that are read for an article. */
const MAX_ZONES = 1000;
/** How many numbers to try for a new comment, when others take them first. */
const MAX_CREATE_ATTEMPTS = 10;
/** Seconds that AntTP caches a comment's zone. */
const RECORD_TTL = 60;
/** How often, and for how long, to check whether a comment has reached the network. It is slower after a while. */
const POLL_MS = 500;
const SLOW_AFTER_MS = 2 * 60_000;
const SLOW_POLL_MS = 5000;
const STOP_AFTER_MS = 30 * 60_000;

export interface Comment {
  /** Name of the PNR zone that holds it, and that it can be opened with. */
  zone: string;
  /** Its place in the thread. Numbers are first come, first served, so a later comment can't take an earlier one. */
  number: number;
  text: string;
  /** When it was written, in milliseconds. It is claimed by its author, so it is only shown, not used for the order. */
  time: number;
  /** Whether its zone was changed after it was created. */
  edited: boolean;
  /** Zone of the comment that it replies to. */
  replyTo?: string;
  /** Address of the identity that signed it. */
  author?: string;
  /** Whether its signature is verified, or `pending` while the status of its key isn't known. */
  verified: true | 'pending';
}

export interface ThreadComment extends Comment {
  depth: number;
}

export interface PublishResult {
  success: boolean;
  /** It was accepted, but it isn't known whether it reached the network. AntTP may still finish it. */
  pending?: boolean;
  /** The comment as it was stored, as AntTP may not find it for a minute. Not set while it is pending. */
  comment?: Comment;
  error?: string;
}

/**
 * Records of comments that lost their number to someone else's, by zone. The user's own AntTP keeps
 * serving them, as it caches final pointers without an expiry, although others see the other comment.
 */
const LOST_KEY = 'imim-lost-comments';
const MAX_LOST = 100;
let lostRecords: Record<string, string> = {};

function getLostRecords(): Record<string, string> {
  try {
    lostRecords = { ...JSON.parse(localStorage.getItem(LOST_KEY) ?? '{}'), ...lostRecords };
  } catch {
    // there is no storage, or it can't be used, so they are only kept until the page is closed
  }
  return lostRecords;
}

function addLostRecord(name: string, text: string) {
  const { [name]: _, ...others } = getLostRecords();
  lostRecords = Object.fromEntries([...Object.entries(others), [name, text]].slice(-MAX_LOST));
  try {
    localStorage.setItem(LOST_KEY, JSON.stringify(lostRecords));
  } catch {
    // as above
  }
}

interface PnrZone {
  records: Record<string, { record_type: string; text?: string }>;
  is_signed?: boolean;
  version?: number;
  signature?: { identity?: string | null; verified?: boolean | 'pending'; key_status?: string; invalid_reason?: string };
}

// Simple list of blocked words
// More variations can be added here
const BLOCKED_WORDS = ['badword1', 'badword2', 'shit', 'fuck', 'damn', 'hell'];

export function sanitiseComment(text: string): string {
  if (!text) return '';

  // 1. Strip control characters
  let sanitised = text.replace(/[\x00-\x1F\x7F]/g, '');

  // 2. Only include alphanumeric characters and basic punctuation
  // Allowed: a-z, A-Z, 0-9, space, and . , ! ? ( ) ' \" - [ ] * _ : /
  // We added [ ] * _ : / to support basic markdown and protocol parts after sanitisation
  sanitised = sanitised.replace(/[^a-zA-Z0-9\s.,!?'"()\-_\[\]*:/]/g, '');

  // 3. Strip URLs
  sanitised = sanitised.replace(/https?:\/\/[^\s]+/gi, '[URL REMOVED]');

  // 4. Strip swear words
  BLOCKED_WORDS.forEach(word => {
    const regex = new RegExp(`\\b${word}\\b`, 'gi');
    sanitised = sanitised.replace(regex, '****');
  });

  return sanitised;
}

/** Comments can be written by anyone, so they can't have links, which could run scripts, or load images. */
const commentMarked = new Marked({
  renderer: {
    link: (_href, _title, text) => text,
    image: (_href, _title, text) => text
  }
});

export function renderComment(text: string): string {
  const sanitised = sanitiseComment(text);
  try {
    return commentMarked.parse(sanitised) as string;
  } catch (e) {
    // e.g. thousands of nested lists. One comment must not stop the others from being shown
    console.error('Error rendering comment:', e);
    const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return `<p>${sanitised.replace(/[&<>"']/g, (character) => escapes[character])}</p>`;
  }
}

/**
 * Name of the zone of a comment on an article. Comments are numbered from 1.
 *
 * The browser's own SHA-256 isn't used, as it is missing on `http://` pages.
 */
export function commentZoneName(blog: string, path: string, number: number): string {
  // neither a name nor a path can contain a line break
  const hash = bytesToHex(sha256(`${blog.toLowerCase()}\n${path}`)).slice(0, 32);
  return `imim-${hash}-${number}`;
}

/**
 * Loads the comments of an article. `onComments` is called with all of those found so far, each time
 * that more are. Gives whether some could not be loaded.
 */
export async function getComments(
  blog: string,
  path: string,
  onComments: (comments: Comment[]) => void,
  fetchFn: typeof fetch = fetch
): Promise<{ incomplete: boolean }> {
  const comments = new Map<string, Comment>();
  let incomplete = false;
  const { failed } = await scanThread(blog, path, fetchFn, (zones) => {
    for (const { number, name, zone } of zones) {
      if (!zone) continue;
      const text = zone.records?.['']?.text;
      // the comment that took the number can't be seen
      const isLost = text !== undefined && text === getLostRecords()[name];
      // the signer could not be looked up, so the signature may well be valid
      const isUnknown = zone.signature?.verified === false && zone.signature.key_status === 'unresolved';
      if (isLost || isUnknown) {
        incomplete = true;
        continue;
      }
      const comment = toComment(name, number, zone);
      if (!comment) continue;
      // one that was sent twice, or that lost its number, is only shown where it was stored last
      comments.set(comment.author ? `${comment.author} ${text}` : name, comment);
    }
    onComments([...comments.values()].sort((a, b) => a.number - b.number));
  });
  return { incomplete: incomplete || failed > 0 };
}

interface ScannedZone {
  number: number;
  name: string;
  zone?: PnrZone;
}

/**
 * Reads the zones of a thread, up to where several numbers in a row are free.
 *
 * Gives the last number that is taken, and the last one that could not be checked, or 0 if there is none.
 */
async function scanThread(
  blog: string,
  path: string,
  fetchFn: typeof fetch,
  onZones: (zones: ScannedZone[]) => void = () => {}
): Promise<{ last: number; failed: number }> {
  const read = zoneReader(fetchFn);
  let last = 0;
  let failed = 0;
  let free = 0;
  for (let first = 1; first <= MAX_ZONES && free < END_GAP; first += BATCH_SIZE) {
    const zones = await Promise.all(Array.from({ length: BATCH_SIZE }, async (_, i) => {
      const number = first + i;
      const name = commentZoneName(blog, path, number);
      const { status, zone } = await read(name);
      return { number, name, zone, status: status === 404 ? await nameStatus(name, fetchFn) : status };
    }));
    for (const { number, status } of zones) {
      free = status === 404 ? free + 1 : 0;
      if (status >= 500) failed = number;
      // others can't be shown, e.g. 403 for a blocked identity, or 400 for a zone that isn't valid
      else if (status !== 404) last = number;
    }
    onZones(zones);
    // AntTP can't reach the network, so the others would fail too
    if (zones.every(({ status }) => status >= 500)) break;
  }
  return { last, failed };
}

/**
 * Status of the pointer of a name that has no zone: 404 if the name is free. Otherwise it was taken,
 * but the zone wasn't uploaded, which must not end the thread.
 */
async function nameStatus(name: string, fetchFn: typeof fetch): Promise<number> {
  const res = await apiFetch(apiUrl('pointer', name), { headers: { 'accept': 'application/json', 'x-data-seed': 'resolver' } }, fetchFn);
  return res.ok || res.status >= 500 ? res.status : 404;
}

/**
 * Reads zones with their signatures verified by AntTP.
 *
 * AntTP will only verify them when asked to with `declared` (traktion/AntTP#351). Versions before that
 * always verify them, but take it for a signer that they aren't signed by, so they are asked without it.
 */
function zoneReader(fetchFn: typeof fetch) {
  let knowsDeclared = true;
  return async function read(name: string): Promise<{ status: number; zone?: PnrZone }> {
    const isDeclared = knowsDeclared;
    const headers: Record<string, string> = { 'accept': 'application/json', ...(isDeclared && { 'x-signer-public-key': 'declared' }) };
    const res = await apiFetch(apiUrl('pnr', name), { headers }, fetchFn);
    if (!res.ok) return { status: res.status };
    const zone: PnrZone = await res.json();
    if (isDeclared && zone.signature?.verified === false && zone.signature.invalid_reason?.includes('not signed by [declared]')) {
      knowsDeclared = false;
      return read(name);
    }
    return { status: res.status, zone };
  };
}

/** The comment in a zone, unless it isn't signed, its signature isn't valid, or it isn't a valid comment. */
function toComment(name: string, number: number, zone: PnrZone): Comment | undefined {
  const verified = zone.signature?.verified;
  if (!zone.is_signed || (verified !== true && verified !== 'pending')) return undefined;
  const record = zone.records?.[''];
  if (record?.record_type !== 'TXT') return undefined;

  let content: any;
  try {
    content = JSON.parse(record.text ?? '');
  } catch {
    return undefined;
  }
  const text = content?.text;
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_COMMENT_LENGTH) return undefined;
  const time = typeof content.time === 'string' ? Date.parse(content.time) : NaN;
  if (Number.isNaN(time)) return undefined;
  return {
    zone: name,
    number,
    text,
    time,
    edited: (zone.version ?? 0) > 0,
    replyTo: typeof content.reply_to === 'string' ? content.reply_to : undefined,
    author: zone.signature?.identity ?? undefined,
    verified
  };
}

/**
 * Puts comments in order of their numbers, with replies below the comment they reply to. A reply is
 * put with the others if that comment isn't shown, or is a later one, which it can't have replied to.
 */
export function toThread(comments: Comment[]): ThreadComment[] {
  const sorted = [...comments].sort((a, b) => a.number - b.number);
  const numbers = new Map(sorted.map((comment) => [comment.zone, comment.number]));
  const replies = new Map<string | undefined, Comment[]>();
  for (const comment of sorted) {
    const isReply = (numbers.get(comment.replyTo ?? '') ?? Infinity) < comment.number;
    const parent = isReply ? comment.replyTo : undefined;
    replies.set(parent, [...(replies.get(parent) ?? []), comment]);
  }

  const thread: ThreadComment[] = [];
  const waiting = (replies.get(undefined) ?? []).map((comment) => ({ ...comment, depth: 0 })).reverse();
  while (waiting.length > 0) {
    const comment = waiting.pop()!;
    thread.push(comment);
    waiting.push(...(replies.get(comment.zone) ?? []).map((reply) => ({ ...reply, depth: comment.depth + 1 })).reverse());
  }
  return thread;
}

/**
 * Signs a comment and sends it to the network, in a zone with the next free number. If someone else
 * takes the number first, the one after it is tried. `onSlow` is called if it takes long.
 */
export async function publishComment(
  blog: string,
  path: string,
  text: string,
  replyTo?: Pick<Comment, 'zone'>,
  onSlow: () => void = () => {},
  fetchFn: typeof fetch = fetch
): Promise<PublishResult> {
  try {
    if (isAddress(blog)) throw new Error('Open the blog by its name to comment on it');
    if (!text.trim()) throw new Error('The comment is empty');
    if (text.length > MAX_COMMENT_LENGTH) throw new Error(`Comments can have at most ${MAX_COMMENT_LENGTH} characters`);
    // both are checked first, as a zone that was created can't be removed
    const [author] = await Promise.all([requireIdentity(fetchFn), requireSigning(fetchFn)]);

    const content = { text, time: new Date().toISOString(), ...(replyTo && { reply_to: replyTo.zone }) };
    const records = { '': { record_type: 'TXT', text: JSON.stringify(content), ttl: RECORD_TTL } };

    // gaps are left alone, as a comment there would come before older ones
    const { last, failed } = await scanThread(blog, path, fetchFn);
    if (failed > last) throw new Error('The comments of this article could not be checked. Try again later');
    let unfinished = 0;
    for (let number = last + 1; number <= last + MAX_CREATE_ATTEMPTS; number++) {
      if (number > MAX_ZONES) throw new Error('This article has too many comments');
      // it would be after the end of the thread
      if (unfinished >= END_GAP) throw new Error('Several of your comments on this article did not finish, so AntTP can\'t add more. Try again after someone else has commented');
      const name = commentZoneName(blog, path, number);
      const { status, body } = await createZone({ name, records, is_signed: true }, fetchFn);
      if (status < 400) {
        const outcome = await followCommands(JSON.parse(body).command_ids ?? [], onSlow, fetchFn);
        if (outcome === 'unknown') return { success: true, pending: true };
        if (outcome === 'stored') {
          const comment = { zone: name, number, text, time: Date.parse(content.time), edited: false, replyTo: replyTo?.zone, author, verified: true as const };
          return { success: true, pending: false, comment };
        }
        addLostRecord(name, records[''].text);
        unfinished = 0;
      } else if (body.includes('already used by your personal pointer')) {
        // an earlier comment of the user didn't finish, and others don't see that its number is used
        unfinished++;
      } else if (body.includes('already registered')) {
        unfinished = 0;
      } else {
        throw new Error(`Failed to add the comment: ${status} ${body}`);
      }
    }
    throw new Error('Others are commenting at the same time. Try again');
  } catch (e) {
    console.error('Error publishing comment:', e);
    return { success: false, error: (e as Error).message };
  }
}

async function createZone(zone: object, fetchFn: typeof fetch): Promise<{ status: number; body: string }> {
  try {
    const res = await apiFetch(apiUrl('pnr', 'mutable'), {
      method: 'POST',
      headers: { 'accept': 'application/json', 'content-type': 'application/json', 'x-store-type': 'network' },
      body: JSON.stringify(zone)
    }, fetchFn);
    return { status: res.status, body: await res.text() };
  } catch {
    // AntTP could be used just before, so it may have accepted it
    throw new Error('The connection to AntTP was lost, so your comment may have been sent. Reload the page to check before you try again');
  }
}

/**
 * Waits for the writes of a comment to reach the network. They can still be refused there, if someone
 * else took the number at the same time.
 */
async function followCommands(ids: string[], onSlow: () => void, fetchFn: typeof fetch): Promise<'stored' | 'taken' | 'unknown'> {
  let waiting = ids;
  let isUnknown = false;
  let isSlow = false;
  for (let waited = 0; waiting.length > 0;) {
    const unfinished: string[] = [];
    for (const id of waiting) {
      const command = await getCommand(id, fetchFn);
      if (command === 'unlisted') {
        // e.g. AntTP was restarted
        isUnknown = true;
      } else if (command?.state === 'FAILED' || command?.state === 'ABORTED') {
        const reason = command.error?.message ?? command.state;
        if (/\bfinal\b|\bfork/i.test(reason)) return 'taken';
        // paid for, or maybe, and kept by AntTP to be finished later
        if (command.error?.kind !== 'UNRESOLVED') throw new Error(`The comment did not reach the network: ${reason}`);
        isUnknown = true;
      } else if (command?.state !== 'COMPLETED') {
        unfinished.push(id);
      }
    }
    waiting = unfinished;
    if (waiting.length === 0) break;
    if (waited >= STOP_AFTER_MS) return 'unknown';
    if (waited >= SLOW_AFTER_MS && !isSlow) {
      isSlow = true;
      onSlow();
    }
    const delay = isSlow ? SLOW_POLL_MS : POLL_MS;
    await new Promise((resolve) => setTimeout(resolve, delay));
    waited += delay;
  }
  return isUnknown ? 'unknown' : 'stored';
}

/** A command, unless it is no longer listed. Undefined if it could not be checked for now. */
async function getCommand(id: string, fetchFn: typeof fetch): Promise<{ state: string; error?: { kind?: string; message?: string } } | 'unlisted' | undefined> {
  try {
    const res = await apiFetch(apiUrl('command', id), { headers: { 'accept': 'application/json' } }, fetchFn);
    if (res.status === 404) return 'unlisted';
    return res.ok ? await res.json() : undefined;
  } catch {
    return undefined;
  }
}

/** Comments are signed with the identity of AntTP's app key. */
async function requireIdentity(fetchFn: typeof fetch): Promise<string | undefined> {
  const res = await apiFetch(apiUrl('identity'), { headers: { 'accept': 'application/json' } }, fetchFn);
  const identity = res.ok ? await res.json() : undefined;
  if (res.status >= 500 || identity?.key_status === 'unresolved') {
    throw new Error('Your identity could not be checked. Try again later');
  }
  if (res.status === 404) {
    // AntTP can also miss one for a while after it was created
    throw new Error('Comments are signed with your identity, and AntTP found none for its app key. Create one in AntTP, or try again in a minute if you have one');
  }
  if (!identity?.valid || identity.key_status !== 'current') {
    throw new Error('Comments are signed with your identity, and the one of AntTP\'s app key can\'t be used. Check it in AntTP');
  }
  return identity.identity;
}

/** Older versions of AntTP ignore that a zone is to be signed, and would publish it without a signature. */
async function requireSigning(fetchFn: typeof fetch) {
  const res = await apiFetch(apiUrl('api-docs', 'openapi.json'), undefined, fetchFn);
  const api = res.ok ? await res.json() : undefined;
  if (!api?.components?.schemas?.PnrZone?.properties?.is_signed) {
    throw new Error('This version of AntTP can\'t sign comments. Update it to 0.27.34 or later');
  }
}
