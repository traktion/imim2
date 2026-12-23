import { Marked } from 'marked';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
import { apiFetch, apiUrl } from './api';
import { isAddress } from './blog';

/** Longest text of a comment, in characters. Longer ones are not shown. */
export const MAX_COMMENT_LENGTH = 5000;
/** Zones that are read at the same time. */
const BATCH_SIZE = 4;
/** Zones that must be missing in a row to be the end of a thread, so that one failed upload doesn't end it. */
const END_GAP = 3;
/** Most zones that are read for an article. */
const MAX_ZONES = 1000;
/** How many numbers to try for a new comment, when others take them first. */
const MAX_CREATE_ATTEMPTS = 10;
/** Seconds that AntTP caches a comment's zone. */
const RECORD_TTL = 60;
/** How often, and how many times, to check whether a comment has reached the network: 2 minutes in all. */
const COMMAND_POLL_MS = 500;
const COMMAND_POLLS = 240;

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
  /** It was accepted, but has not reached the network yet. */
  pending?: boolean;
  error?: string;
}

/**
 * Records of comments that lost their number to someone else's, by zone. The user's own AntTP serves
 * them for a while, until it looks up the zone again, although they were stored with a later number.
 */
const lostRecords = new Map<string, string>();

interface PnrZone {
  records: Record<string, { record_type: string; text?: string }>;
  is_signed?: boolean;
  version?: number;
  signature?: { identity?: string | null; verified?: boolean | 'pending'; invalid_reason?: string };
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
  return commentMarked.parse(sanitiseComment(text)) as string;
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
  const read = zoneReader(fetchFn);
  const comments: Comment[] = [];
  let incomplete = false;
  let missing = 0;
  for (let first = 1; first <= MAX_ZONES && missing < END_GAP; first += BATCH_SIZE) {
    const numbers = Array.from({ length: BATCH_SIZE }, (_, i) => first + i);
    const results = await Promise.all(numbers.map((number) => read(commentZoneName(blog, path, number))));
    results.forEach(({ status, zone }, i) => {
      missing = status === 404 ? missing + 1 : 0;
      // others are skipped, e.g. 403 for a blocked identity, or 400 for a zone that isn't valid
      if (status >= 500) incomplete = true;
      const comment = zone && toComment(commentZoneName(blog, path, numbers[i]), numbers[i], zone);
      if (comment) comments.push(comment);
    });
    onComments([...comments]);
  }
  return { incomplete };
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
  const record = zone.records[''];
  if (record?.record_type !== 'TXT' || record.text === lostRecords.get(name)) return undefined;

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
 * takes the number first, the one after it is tried.
 */
export async function publishComment(
  blog: string,
  path: string,
  text: string,
  replyTo?: Pick<Comment, 'zone'>,
  fetchFn: typeof fetch = fetch
): Promise<PublishResult> {
  try {
    if (isAddress(blog)) throw new Error('Open the blog by its name to comment on it');
    if (!text.trim()) throw new Error('The comment is empty');
    if (text.length > MAX_COMMENT_LENGTH) throw new Error(`Comments can have at most ${MAX_COMMENT_LENGTH} characters`);
    // both are checked first, as a zone that was created can't be removed
    await Promise.all([requireIdentity(fetchFn), requireSigning(fetchFn)]);

    const content = { text, time: new Date().toISOString(), ...(replyTo && { reply_to: replyTo.zone }) };
    const records = { '': { record_type: 'TXT', text: JSON.stringify(content), ttl: RECORD_TTL } };

    const first = await firstFreeNumber(blog, path, fetchFn);
    for (let number = first; number < first + MAX_CREATE_ATTEMPTS; number++) {
      const name = commentZoneName(blog, path, number);
      const res = await apiFetch(apiUrl('pnr', 'mutable'), {
        method: 'POST',
        headers: { 'accept': 'application/json', 'content-type': 'application/json', 'x-store-type': 'network' },
        body: JSON.stringify({ name, records, is_signed: true })
      }, fetchFn);
      if (res.ok) {
        const outcome = await followCommands((await res.json()).command_ids ?? [], fetchFn);
        if (outcome !== 'taken') return { success: true, pending: outcome === 'pending' };
        lostRecords.set(name, records[''].text);
        continue;
      }
      const reason = await res.text();
      if (!reason.includes('already registered')) throw new Error(`Failed to add the comment: ${res.status} ${reason}`);
    }
    throw new Error('Others are commenting at the same time. Try again');
  } catch (e) {
    console.error('Error publishing comment:', e);
    return { success: false, error: (e as Error).message };
  }
}

/** The first number without a zone, as far as AntTP knows. It can remember that there was none for a while. */
async function firstFreeNumber(blog: string, path: string, fetchFn: typeof fetch): Promise<number> {
  for (let first = 1; first <= MAX_ZONES; first += BATCH_SIZE) {
    const numbers = Array.from({ length: BATCH_SIZE }, (_, i) => first + i);
    const responses = await Promise.all(numbers.map((number) =>
      apiFetch(apiUrl('pnr', commentZoneName(blog, path, number)), { headers: { 'accept': 'application/json' } }, fetchFn)));
    const free = responses.findIndex((res) => res.status === 404);
    if (free !== -1) return numbers[free];
  }
  throw new Error('This article has too many comments');
}

/**
 * Waits for the writes of a comment to reach the network. They can still be refused there, if someone
 * else took the number at the same time.
 */
async function followCommands(ids: string[], fetchFn: typeof fetch): Promise<'stored' | 'taken' | 'pending'> {
  let waiting = ids;
  for (let poll = 0; waiting.length > 0; poll++) {
    if (poll === COMMAND_POLLS) return 'pending';
    if (poll > 0) await new Promise((resolve) => setTimeout(resolve, COMMAND_POLL_MS));
    const unfinished: string[] = [];
    for (const id of waiting) {
      const res = await apiFetch(apiUrl('command', id), { headers: { 'accept': 'application/json' } }, fetchFn);
      // it is no longer listed, or can't be checked for now, so its result isn't known
      if (!res.ok) return 'pending';
      const { state, error } = await res.json();
      if (state === 'FAILED' || state === 'ABORTED') {
        const reason = error?.message ?? state;
        if (/\bfinal\b|\bfork/i.test(reason)) return 'taken';
        throw new Error(`The comment did not reach the network: ${reason}`);
      }
      if (state !== 'COMPLETED') unfinished.push(id);
    }
    waiting = unfinished;
  }
  return 'stored';
}

/** Comments are signed with the identity of AntTP's app key. */
async function requireIdentity(fetchFn: typeof fetch) {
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
}

/** Older versions of AntTP ignore that a zone is to be signed, and would publish it without a signature. */
async function requireSigning(fetchFn: typeof fetch) {
  const res = await apiFetch(apiUrl('api-docs', 'openapi.json'), undefined, fetchFn);
  const api = res.ok ? await res.json() : undefined;
  if (!api?.components?.schemas?.PnrZone?.properties?.is_signed) {
    throw new Error('This version of AntTP can\'t sign comments. Update it to 0.27.34 or later');
  }
}
