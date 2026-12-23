import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import {
  commentZoneName, getComments, MAX_COMMENT_LENGTH, publishComment, renderComment, sanitiseComment, toThread, type Comment
} from './comments';

const ME = 'aa'.repeat(32);
const BOB = 'bb'.repeat(32);
const API = '//v1.rest.api';
const name = (number: number) => commentZoneName('blog', 'article.md', number);

const respond = (status: number, body: unknown = {}) => ({
  ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body)
});
const txt = (text: string, time = '2026-12-01T00:00:00.000Z', more = {}) =>
  ({ record_type: 'TXT', ttl: 60, text: JSON.stringify({ text, time, ...more }) });
const zone = (record: object, signature = {}, more = {}) =>
  ({ records: { '': record }, is_signed: true, version: 0, signature: { identity: BOB, verified: true, ...signature }, ...more });

/** AntTP with these zones, by number. A number stands for an error with that status. */
function anttp(zones: Record<number, object | number>, options: { identity?: any; canSign?: boolean; onWrite?: (body: any) => any; commands?: Record<string, any> } = {}) {
  return vi.fn(async (url: string, init: any = {}) => {
    if (url === `${API}/identity`) return options.identity ?? respond(200, { identity: ME, valid: true, key_status: 'current' });
    if (url === `${API}/api-docs/openapi.json`) {
      return respond(200, { components: { schemas: { PnrZone: { properties: options.canSign === false ? {} : { is_signed: {} } } } } });
    }
    if (url.startsWith(`${API}/command/`)) return options.commands?.[url.split('/').pop()!] ?? respond(200, { state: 'COMPLETED' });
    if (init.method) return options.onWrite?.(JSON.parse(init.body)) ?? respond(201, { command_ids: ['1', '2'] });
    const found = Object.entries(zones).find(([number]) => url === `${API}/pnr/${name(Number(number))}`)?.[1];
    if (found === undefined) return respond(404);
    return typeof found === 'number' ? respond(found) : respond(200, found);
  });
}
const writes = (mock: any) => mock.mock.calls.filter(([, init]: any) => init?.method).map(([url, init]: any) => ({ url, method: init.method, headers: init.headers, body: JSON.parse(init.body) }));

async function load(mock: any) {
  let comments: Comment[] = [];
  const { incomplete } = await getComments('blog', 'article.md', (found) => (comments = found), mock);
  return { comments, incomplete, texts: comments.map((comment) => comment.text) };
}

describe('comments utility', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  describe('commentZoneName', () => {
    it('is the SHA-256 of the name and path, and a valid PNR name', () => {
      // printf 'blog\narticle.md' | sha256sum
      expect(commentZoneName('blog', 'article.md', 1)).toBe('imim-5c274d8fb7d8b7c3ace19c166e54fd50-1');
      expect(commentZoneName('Blog', 'article.md', 1)).toBe(name(1));
    });

    it('differs for each path', () => {
      expect(commentZoneName('blog', 'a/intro.md', 1)).not.toBe(commentZoneName('blog', 'b/intro.md', 1));
    });
  });

  describe('getComments', () => {
    it('reads every zone, in order of their numbers', async () => {
      const mock = anttp(Object.fromEntries([1, 2, 3, 4, 5].map((n) => [n, zone(txt(`Comment ${n}`))])));
      const { comments, texts, incomplete } = await load(mock);
      expect(texts).toEqual([1, 2, 3, 4, 5].map((n) => `Comment ${n}`));
      expect(comments[0]).toMatchObject({ zone: name(1), number: 1, author: BOB, verified: true, edited: false });
      expect(incomplete).toBe(false);
      expect(mock).toHaveBeenCalledTimes(8);
    });

    it('finishes without comments when there are none', async () => {
      expect(await load(anttp({}))).toEqual({ comments: [], texts: [], incomplete: false });
    });

    it('reads past a zone that is missing, but not past several', async () => {
      const { texts } = await load(anttp({ 1: zone(txt('One')), 4: zone(txt('Four')), 5: zone(txt('Five')), 9: zone(txt('Nine')) }));
      expect(texts).toEqual(['One', 'Four', 'Five']);
    });

    it('skips zones that are not signed, not valid or refused, and reads those after them', async () => {
      const { texts, incomplete } = await load(anttp({
        1: zone(txt('Not signed'), {}, { is_signed: false }),
        2: { records: { '': txt('From an old AntTP') } },
        3: zone(txt('Not valid'), { verified: false }),
        4: 403,
        5: 400,
        6: zone(txt('Not verified'), { verified: undefined }),
        7: zone(txt('Pending'), { verified: 'pending' })
      }));
      expect(texts).toEqual(['Pending']);
      expect(incomplete).toBe(false);
    });

    it('tells when a zone could not be read', async () => {
      const { texts, incomplete } = await load(anttp({ 1: 502, 2: zone(txt('Read')) }));
      expect(texts).toEqual(['Read']);
      expect(incomplete).toBe(true);
    });

    it.each([
      ['not JSON', { record_type: 'TXT', text: '{' }], ['null', { record_type: 'TXT', text: 'null' }], ['an address', { record_type: 'A', address: 'x' }],
      ['a number', { record_type: 'TXT', text: JSON.stringify({ text: 1, time: '2026-12-01' }) }], ['empty', txt(' ')],
      ['too long', txt('a'.repeat(MAX_COMMENT_LENGTH + 1))], ['without a time', txt('No time', 'yesterday')]
    ])('skips a record that is %s', async (_, record) => {
      expect((await load(anttp({ 1: zone(record), 2: zone(txt('Good')) }))).texts).toEqual(['Good']);
    });

    it('tells which comments were changed', async () => {
      const { comments } = await load(anttp({ 1: zone(txt('New')), 2: zone(txt('Changed'), {}, { version: 1 }) }));
      expect(comments.map((comment) => comment.edited)).toEqual([false, true]);
    });

    it('asks AntTP to verify the declared signer', async () => {
      const mock = anttp({ 1: zone(txt('One')) });
      await load(mock);
      expect(mock.mock.calls.every(([, init]) => init.headers['x-signer-public-key'] === 'declared')).toBe(true);
    });

    it('asks without it when AntTP takes it for another signer', async () => {
      const zones = anttp(Object.fromEntries([1, 2, 3, 4, 5].map((n) => [n, zone(txt(`Comment ${n}`))])));
      const mock = vi.fn(async (url: string, init: any) => {
        const isRefused = init.headers['x-signer-public-key'] && [1, 2, 3, 4, 5].some((n) => url.endsWith(name(n)));
        return isRefused ? respond(200, zone(txt('?'), { verified: false, invalid_reason: 'the zone was not signed by [declared]' })) : zones(url, init);
      });
      expect((await load(mock)).texts).toHaveLength(5);
      // the first four twice, then the next four once
      expect(mock).toHaveBeenCalledTimes(12);
    });

    it('rejects when the API is blocked', async () => {
      await expect(load(vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))).rejects.toThrow('--cors-allowed-origins');
    });
  });

  describe('toThread', () => {
    const comment = (number: number, replyTo?: number, time = 0): Comment =>
      ({ zone: `z${number}`, number, text: '', time, edited: false, replyTo: replyTo ? `z${replyTo}` : undefined, verified: true });
    const show = (comments: Comment[]) => toThread(comments).map(({ number, depth }) => `${'-'.repeat(depth)}${number}`);

    it('is in order of the numbers, whatever the times are', () => {
      expect(show([comment(3, undefined, 1), comment(1, undefined, 3), comment(2, undefined, 2)])).toEqual(['1', '2', '3']);
    });

    it('puts replies below their parents', () => {
      expect(show([comment(1), comment(2), comment(3), comment(4, 2), comment(5, 1), comment(6, 4), comment(7, 2)]))
        .toEqual(['1', '-5', '2', '-4', '--6', '-7', '3']);
    });

    it('puts replies to missing or later comments, or to themselves, with the others', () => {
      expect(show([comment(1, 3), comment(2, 9), comment(3, 1), comment(4, 4)])).toEqual(['1', '-3', '2', '4']);
    });
  });

  describe('publishComment', () => {
    const publish = (mock: any, text = 'Hello', replyTo?: any) => publishComment('blog', 'article.md', text, replyTo, mock);
    const taken = (number: number) => respond(400, { CreateError: { InvalidData: `PNR name [${name(number)}] is already registered at [x]` } });
    const names = (mock: any) => writes(mock).map((write: any) => write.body.name);

    it('creates a signed zone with the next free number', async () => {
      const mock = anttp({ 1: zone(txt('Bob')), 2: 403, 3: 502, 4: 400, 5: zone(txt('Mine'), { identity: ME }) });
      expect(await publish(mock)).toEqual({ success: true, pending: false });
      const [write, ...others] = writes(mock);
      expect(others).toEqual([]);
      expect(write).toMatchObject({ url: `${API}/pnr/mutable`, method: 'POST', headers: { 'x-store-type': 'network' }, body: { name: name(6), is_signed: true } });
      expect(Object.keys(write.body.records)).toEqual(['']);
      expect(write.body.records[''].record_type).toBe('TXT');
      expect(JSON.parse(write.body.records[''].text)).toEqual({ text: 'Hello', time: expect.stringMatching(/^\d{4}-.*Z$/) });
    });

    it('refers to the comment that it replies to', async () => {
      const mock = anttp({ 1: zone(txt('Bob')) });
      await publish(mock, 'Reply', { zone: name(1) });
      expect(JSON.parse(writes(mock)[0].body.records[''].text).reply_to).toBe(name(1));
    });

    it('tries the next number when someone else has taken it', async () => {
      const mock = anttp({}, { onWrite: (body) => body.name === name(1) ? taken(1) : undefined });
      expect((await publish(mock)).success).toBe(true);
      expect(names(mock)).toEqual([name(1), name(2)]);
    });

    it.each(['pointer [x] is already final', 'pointer is final: x', 'pointer forked at x'])('tries the next number when the network refuses it: %s', async (message) => {
      const mock = anttp({}, {
        onWrite: (body) => respond(201, { command_ids: [body.name === name(1) ? 'lost' : 'won'] }),
        commands: { lost: respond(200, { state: 'FAILED', error: { message } }) }
      });
      expect(await publish(mock)).toEqual({ success: true, pending: false });
      expect(names(mock)).toEqual([name(1), name(2)]);
    });

    it('does not show my copy of a comment that lost its number, but shows the one that took it', async () => {
      const lost = (n: number) => commentZoneName('lost', 'a.md', n);
      const zones: Record<string, any> = {};
      const mock: any = vi.fn(async (url: string, init: any = {}) => {
        if (url.includes('/command/')) return respond(200, url.endsWith(lost(1)) ? { state: 'FAILED', error: { message: 'pointer is final: x' } } : { state: 'COMPLETED' });
        if (!init.method && url.includes('/pnr/')) return zones[url.split('/').pop()!] ? respond(200, zones[url.split('/').pop()!]) : respond(404);
        if (!init.method) return anttp({})(url, init);
        const body = JSON.parse(init.body);
        zones[body.name] = zone(body.records['']);
        return respond(201, { command_ids: [body.name] });
      });
      const show = async () => { let texts: string[] = []; await getComments('lost', 'a.md', (found) => (texts = found.map((c) => c.text)), mock); return texts; };
      await publishComment('lost', 'a.md', 'Mine', undefined, mock);
      expect(await show()).toEqual(['Mine']);
      zones[lost(1)] = zone(txt('Theirs'));
      expect(await show()).toEqual(['Theirs', 'Mine']);
    });

    it('fails when the network could not store it for another reason', async () => {
      const mock = anttp({}, { commands: { 2: respond(200, { state: 'FAILED', error: { message: 'no funds' } }) } });
      const result = await publish(mock);
      expect(result.success).toBe(false);
      expect(result.error).toContain('no funds');
      expect(writes(mock)).toHaveLength(1);
    });

    it('is pending when the result is not known', async () => {
      expect(await publish(anttp({}, { commands: { 1: respond(404) } }))).toEqual({ success: true, pending: true });
    });

    it('is pending when the network takes too long', async () => {
      vi.useFakeTimers();
      const result = publish(anttp({}, { commands: { 1: respond(200, { state: 'RUNNING' }) } }));
      await vi.advanceTimersByTimeAsync(121_000);
      expect(await result).toEqual({ success: true, pending: true });
      vi.useRealTimers();
    });

    it('stops at any other error', async () => {
      const mock = anttp({}, { onWrite: () => respond(503, 'queue is full') });
      expect((await publish(mock)).error).toContain('503');
      expect(writes(mock)).toHaveLength(1);
    });

    it.each([
      ['no identity', { identity: respond(404) }, 'identity'],
      ['no app seed', { identity: respond(412) }, 'identity'],
      ['an identity that can not be checked', { identity: respond(200, { identity: ME, valid: true, key_status: 'unresolved' }) }, 'Try again later'],
      ['a rotated key', { identity: respond(200, { identity: ME, valid: true, key_status: 'superseded' }) }, 'identity'],
      ['an AntTP that can not sign zones', { canSign: false }, 'can\'t sign comments']
    ])('publishes nothing with %s', async (_, options, error) => {
      const mock = anttp({}, options as any);
      const result = await publish(mock);
      expect(result.success).toBe(false);
      expect(result.error).toContain(error);
      expect(writes(mock)).toEqual([]);
    });

    it('refuses comments that are empty or too long, or on a blog opened by its address', async () => {
      const mock = anttp({});
      expect((await publish(mock, ' ')).success).toBe(false);
      expect((await publish(mock, 'a'.repeat(MAX_COMMENT_LENGTH + 1))).success).toBe(false);
      expect((await publishComment(ME, 'article.md', 'Hello', undefined, mock as any)).error).toContain('by its name');
      expect(mock).not.toHaveBeenCalled();
    });
  });

  describe('sanitiseComment', () => {
    it('strips control characters', () => {
      expect(sanitiseComment('Hello\x00World')).toBe('HelloWorld');
    });

    it('strips URLs', () => {
      expect(sanitiseComment('Check this http://example.com link')).toBe('Check this [URL REMOVED] link');
      expect(sanitiseComment('Check this https://example.com link')).toBe('Check this [URL REMOVED] link');
    });

    it('strips swear words', () => {
      expect(sanitiseComment('This is shit')).toBe('This is ****');
      expect(sanitiseComment('FUCK that')).toBe('**** that');
    });

    it('restricts characters to alphanumeric and basic punctuation', () => {
      expect(sanitiseComment('Hello! How are you? (fine) - "quoted" @#$%')).toBe('Hello! How are you? (fine) - "quoted" ');
    });
  });

  describe('renderComment', () => {
    it('renders markdown to HTML', () => {
      const result = renderComment('**bold** and *italic*');
      expect(result).toContain('<strong>bold</strong>');
      expect(result).toContain('<em>italic</em>');
    });

    it('has no links or images', () => {
      const result = renderComment('[click](javascript:alert(1)) ![pic](//evil/x.png) www.evil.com [ref]\n\n[ref]: javascript:alert(1)');
      expect(result).not.toMatch(/<a|<img|href|src/);
      expect(result).toContain('click');
      expect(result).toContain('pic');
    });

    it('has no HTML of the author', () => {
      expect(renderComment('<img src=x onerror=alert(1)><script>alert(1)</script>')).not.toMatch(/<(img|script)/);
    });

    it('sanitises before rendering', () => {
      const result = renderComment('**bold** shit http://example.com');
      expect(result).toContain('<strong>bold</strong>');
      expect(result).toContain('****');
      expect(result).toContain('[URL REMOVED]');
    });
  });
});
