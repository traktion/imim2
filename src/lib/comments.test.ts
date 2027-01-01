import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { Lexer } from 'marked';
import {
  commentPnrName, getComments, MAX_COMMENT_LENGTH, publishComment, renderComment, sanitiseComment, toThread, type Comment
} from './comments';

const ME = 'aa'.repeat(32);
const BOB = 'bb'.repeat(32);
const API = '//v1.rest.api';
const name = (number: number) => commentPnrName('blog', 'article.md', number);

const respond = (status: number, body: unknown = {}) => ({
  ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body)
});
const txt = (text: string, time = '2026-12-01T00:00:00.000Z', more = {}) =>
  ({ record_type: 'TXT', ttl: 60, text: JSON.stringify({ text, time, ...more }) });
const pnr = (record: object, signature = {}, more = {}) =>
  ({ records: { '': record }, is_signed: true, version: 0, signature: { identity: BOB, verified: true, ...signature }, ...more });

/** AntTP with these PNRs, by number. A number stands for an error with that status. */
function anttp(pnrs: Record<number, object | number>, options: { claimed?: number[]; identity?: any; canSign?: boolean; onWrite?: (body: any) => any; commands?: Record<string, any> } = {}) {
  return vi.fn(async (url: string, init: any = {}) => {
    if (url === `${API}/identities`) return options.identity ?? respond(200, { items: [{ identity: ME, valid: true, key_status: 'current' }] });
    if (url === `${API}/api-docs/openapi.json`) {
      return respond(200, { components: { schemas: { PnrZone: { properties: options.canSign === false ? {} : { is_signed: {} } } } } });
    }
    if (url.startsWith(`${API}/commands/`)) return options.commands?.[url.split('/').pop()!] ?? respond(200, { state: 'COMPLETED' });
    if (init.method) return options.onWrite?.(JSON.parse(init.body)) ?? respond(201, { command_ids: ['1', '2'] });
    if (url.startsWith(`${API}/pointers/`)) return respond(options.claimed?.some((number) => url.endsWith(`/${name(number)}`)) ? 200 : 404);
    const found = Object.entries(pnrs).find(([number]) => url === `${API}/pnr/${name(Number(number))}`)?.[1];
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

  describe('commentPnrName', () => {
    it('is the SHA-256 of the name and path, and a valid PNR name', () => {
      // printf 'blog\narticle.md' | sha256sum
      expect(commentPnrName('blog', 'article.md', 1)).toBe('imim-5c274d8fb7d8b7c3ace19c166e54fd50-1');
      expect(commentPnrName('Blog', 'article.md', 1)).toBe(name(1));
    });

    it('differs for each path', () => {
      expect(commentPnrName('blog', 'a/intro.md', 1)).not.toBe(commentPnrName('blog', 'b/intro.md', 1));
    });
  });

  describe('getComments', () => {
    it('reads every PNR, in order of their numbers', async () => {
      const mock = anttp(Object.fromEntries([1, 2, 3, 4, 5].map((n) => [n, pnr(txt(`Comment ${n}`))])));
      const { comments, texts, incomplete } = await load(mock);
      expect(texts).toEqual([1, 2, 3, 4, 5].map((n) => `Comment ${n}`));
      expect(comments[0]).toMatchObject({ pnr: name(1), number: 1, author: BOB, verified: true, edited: false });
      expect(incomplete).toBe(false);
      // eight PNRs, and whether the names of the last three are free
      expect(mock).toHaveBeenCalledTimes(11);
    });

    it('finishes without comments when there are none', async () => {
      expect(await load(anttp({}))).toEqual({ comments: [], texts: [], incomplete: false });
    });

    it('reads past a PNR that is missing, but not past several', async () => {
      const { texts } = await load(anttp({ 1: pnr(txt('One')), 4: pnr(txt('Four')), 5: pnr(txt('Five')), 9: pnr(txt('Nine')) }));
      expect(texts).toEqual(['One', 'Four', 'Five']);
    });

    it('skips PNRs that are not signed, not valid or refused, and reads those after them', async () => {
      const { texts, incomplete } = await load(anttp({
        1: pnr(txt('Not signed'), {}, { is_signed: false }),
        2: { records: { '': txt('From an old AntTP') } },
        3: pnr(txt('Not valid'), { verified: false }),
        4: 403,
        5: 400,
        6: pnr(txt('Not verified'), { verified: undefined }),
        7: pnr(txt('Pending'), { verified: 'pending' })
      }));
      expect(texts).toEqual(['Pending']);
      expect(incomplete).toBe(false);
    });

    it('tells when a PNR could not be read', async () => {
      const { texts, incomplete } = await load(anttp({ 1: 502, 2: pnr(txt('Read')) }));
      expect(texts).toEqual(['Read']);
      expect(incomplete).toBe(true);
    });

    it.each([
      ['not JSON', { record_type: 'TXT', text: '{' }], ['null', { record_type: 'TXT', text: 'null' }], ['an address', { record_type: 'A', address: 'x' }],
      ['a number', { record_type: 'TXT', text: JSON.stringify({ text: 1, time: '2026-12-01' }) }], ['empty', txt(' ')],
      ['too long', txt('a'.repeat(MAX_COMMENT_LENGTH + 1))], ['without a time', txt('No time', 'yesterday')]
    ])('skips a record that is %s', async (_, record) => {
      expect((await load(anttp({ 1: pnr(record), 2: pnr(txt('Good')) }))).texts).toEqual(['Good']);
    });

    it('tells which comments were changed', async () => {
      const { comments } = await load(anttp({ 1: pnr(txt('New')), 2: pnr(txt('Changed'), {}, { version: 1 }) }));
      expect(comments.map((comment) => comment.edited)).toEqual([false, true]);
    });

    it('asks AntTP to verify the declared signer', async () => {
      const mock = anttp({ 1: pnr(txt('One')) });
      await load(mock);
      expect(mock.mock.calls.filter(([url]) => url.includes('/pnr/')).every(([, init]) => init.headers['x-signer-public-key'] === 'declared')).toBe(true);
    });

    it('asks without it when AntTP takes it for another signer', async () => {
      const pnrs = anttp(Object.fromEntries([1, 2, 3, 4, 5].map((n) => [n, pnr(txt(`Comment ${n}`))])));
      const mock = vi.fn(async (url: string, init: any) => {
        const isRefused = init.headers['x-signer-public-key'] && [1, 2, 3, 4, 5].some((n) => url.endsWith(name(n)));
        return isRefused ? respond(200, pnr(txt('?'), { verified: false, invalid_reason: 'the zone was not signed by [declared]' })) : pnrs(url, init);
      });
      expect((await load(mock)).texts).toHaveLength(5);
      // the first four twice, then the next four once
      expect(mock.mock.calls.filter(([url]) => url.includes('/pnr/'))).toHaveLength(12);
    });

    it('reads past numbers that were taken without uploading a comment', async () => {
      const { texts, incomplete } = await load(anttp({ 1: pnr(txt('One')), 6: pnr(txt('Six')) }, { claimed: [2, 3, 4, 5] }));
      expect(texts).toEqual(['One', 'Six']);
      expect(incomplete).toBe(false);
    });

    it('stops when AntTP can not reach the network', async () => {
      const mock = vi.fn(async () => respond(502));
      expect(await load(mock)).toEqual({ comments: [], texts: [], incomplete: true });
      expect(mock).toHaveBeenCalledTimes(4);
    });

    it('tells when the signer of a comment could not be looked up', async () => {
      const { texts, incomplete } = await load(anttp({ 1: pnr(txt('Unknown'), { verified: false, key_status: 'unresolved' }), 2: pnr(txt('Two')) }));
      expect(texts).toEqual(['Two']);
      expect(incomplete).toBe(true);
    });

    it('shows a comment that was stored twice once, but not those of different authors', async () => {
      const { comments } = await load(anttp({ 1: pnr(txt('Same')), 2: pnr(txt('Other')), 3: pnr(txt('Same')), 4: pnr(txt('Same'), { identity: ME }) }));
      expect(comments.map((comment) => comment.number)).toEqual([2, 3, 4]);
    });

    it('rejects when the API is blocked', async () => {
      await expect(load(vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))).rejects.toThrow('--cors-allowed-origins');
    });
  });

  describe('toThread', () => {
    const comment = (number: number, replyTo?: number, time = 0): Comment =>
      ({ pnr: `z${number}`, number, text: '', time, edited: false, replyTo: replyTo ? `z${replyTo}` : undefined, verified: true });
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
    const publish = (mock: any, text = 'Hello', replyTo?: any) => publishComment('blog', 'article.md', text, replyTo, undefined, mock);
    const taken = (number: number) => respond(400, { CreateError: { InvalidData: `PNR name [${name(number)}] is already registered at [x]` } });
    const names = (mock: any) => writes(mock).map((write: any) => write.body.name);

    it('creates a signed PNR with the next free number', async () => {
      const mock = anttp({ 1: pnr(txt('Bob')), 2: 403, 3: 502, 4: 400, 5: pnr(txt('Mine'), { identity: ME }) });
      expect(await publish(mock)).toMatchObject({ success: true, pending: false });
      const [write, ...others] = writes(mock);
      expect(others).toEqual([]);
      expect(write).toMatchObject({ url: `${API}/pnr/mutable`, method: 'POST', headers: { 'x-store-type': 'network' }, body: { name: name(6), is_signed: true } });
      expect(Object.keys(write.body.records)).toEqual(['']);
      expect(write.body.records[''].record_type).toBe('TXT');
      expect(JSON.parse(write.body.records[''].text)).toEqual({ text: 'Hello', time: expect.stringMatching(/^\d{4}-.*Z$/) });
    });

    it('refers to the comment that it replies to', async () => {
      const mock = anttp({ 1: pnr(txt('Bob')) });
      const { comment } = await publish(mock, 'Reply', { pnr: name(1) });
      expect(JSON.parse(writes(mock)[0].body.records[''].text).reply_to).toBe(name(1));
      expect(comment).toMatchObject({ pnr: name(2), number: 2, text: 'Reply', replyTo: name(1), author: ME, edited: false, verified: true });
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
      expect(await publish(mock)).toMatchObject({ success: true, pending: false });
      expect(names(mock)).toEqual([name(1), name(2)]);
    });

    it('hides my copy of a comment that lost its number, also after a reload, and tells that one is missing', async () => {
      const store: Record<string, string> = {};
      vi.stubGlobal('localStorage', { getItem: (key: string) => store[key] ?? null, setItem: (key: string, value: string) => { store[key] = value; } });
      const pnrs: Record<number, any> = {};
      const mock = anttp(pnrs, {
        onWrite: (body) => {
          const number = Number(body.name.split('-').pop());
          pnrs[number] = pnr(body.records['']);
          return respond(201, { command_ids: [number === 1 ? 'lost' : 'won'] });
        },
        commands: { lost: respond(200, { state: 'FAILED', error: { message: 'pointer is final: x' } }) }
      });
      await publish(mock, 'Mine');
      delete pnrs[2];

      vi.resetModules();
      const reloaded = await import('./comments');
      const show = async () => {
        let texts: string[] = [];
        const { incomplete } = await reloaded.getComments('blog', 'article.md', (found) => (texts = found.map((comment) => comment.text)), mock as any);
        return { texts, incomplete };
      };
      expect(await show()).toEqual({ texts: [], incomplete: true });
      pnrs[1] = pnr(txt('Theirs'));
      expect(await show()).toEqual({ texts: ['Theirs'], incomplete: false });
      vi.unstubAllGlobals();
    });

    it('leaves gaps alone, so that it is after all older comments', async () => {
      const mock = anttp({ 1: pnr(txt('One')), 3: pnr(txt('Three')), 4: pnr(txt('Four')) }, { claimed: [5] });
      expect((await publish(mock, 'Reply', { pnr: name(4) })).success).toBe(true);
      expect(names(mock)).toEqual([name(6)]);
    });

    it('skips a number that an unfinished comment of mine uses, but not so many that it would not be shown', async () => {
      const used = (body: any) => respond(400, `PNR name [${body.name}] is already used by your personal pointer [x]. Use another name`);
      const mock = anttp({}, { onWrite: (body) => body.name === name(1) ? used(body) : undefined });
      expect((await publish(mock)).success).toBe(true);
      expect(names(mock)).toEqual([name(1), name(2)]);

      const blocked = anttp({}, { onWrite: used });
      expect((await publish(blocked)).error).toContain('did not finish');
      expect(writes(blocked)).toHaveLength(3);
    });

    it('publishes nothing when the end of the thread is not known', async () => {
      for (const mock of [anttp({ 1: 502, 2: 502, 3: 502, 4: 502 }), anttp({ 1: pnr(txt('One')), 2: 502 })]) {
        expect((await publish(mock)).error).toContain('could not be checked');
        expect(writes(mock)).toEqual([]);
      }
    });

    it('does not go past the last number that is read', async () => {
      const mock = anttp(Object.fromEntries(Array.from({ length: 999 }, (_, i) => [i + 1, 403])), { onWrite: () => taken(1000) });
      expect((await publish(mock)).error).toContain('too many comments');
      expect(names(mock)).toEqual([name(1000)]);
    });

    it('goes on when its progress could not be checked for a moment', async () => {
      const base = anttp({});
      let checks = 0;
      const mock = vi.fn(async (url: string, init: any) => {
        if (url.endsWith('/commands/1') && ++checks < 3) {
          if (checks === 1) throw new TypeError('Failed to fetch');
          return respond(502);
        }
        return base(url, init);
      });
      expect(await publish(mock)).toMatchObject({ success: true, pending: false });
      expect(checks).toBe(3);
    });

    it('tells that it may have been sent when the connection is lost', async () => {
      const result = await publish(anttp({}, { onWrite: () => { throw new TypeError('Failed to fetch'); } }));
      expect(result.success).toBe(false);
      expect(result.error).toContain('may have been sent');
    });

    it('tells when IMIM is not allowed to write', async () => {
      const base = anttp({}, { onWrite: () => { throw new TypeError('Failed to fetch'); } });
      const mock = async (url: string, init: any) => url === `${API}/permissions` ? respond(200, { origin: 'anttp://imim', state: 'undecided' }) : base(url, init);
      expect(await publish(mock)).toMatchObject({ success: false, reason: 'undecided' });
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

    it('is pending when AntTP paid for it, and will finish it later', async () => {
      const unresolved = respond(200, { state: 'FAILED', error: { kind: 'UNRESOLVED', message: 'timed out' } });
      expect(await publish(anttp({}, { commands: { 1: unresolved } }))).toEqual({ success: true, pending: true });
    });

    it('tells when it is slow, and still tries the next number', async () => {
      vi.useFakeTimers();
      let state: any = { state: 'RUNNING' };
      const mock = anttp({}, { onWrite: (body) => respond(201, { command_ids: [body.name === name(1) ? 'slow' : 'won'] }) });
      const onSlow = vi.fn();
      const result = publishComment('blog', 'article.md', 'Hello', undefined, onSlow,
        (async (url: string, init: any) => url.endsWith('/commands/slow') ? respond(200, state) : mock(url, init)) as any);
      await vi.advanceTimersByTimeAsync(119_000);
      expect(onSlow).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(onSlow).toHaveBeenCalledTimes(1);
      state = { state: 'FAILED', error: { kind: 'UNRECOVERABLE', message: 'pointer is final: x' } };
      await vi.advanceTimersByTimeAsync(6_000);
      expect(await result).toMatchObject({ success: true, pending: false });
      expect(names(mock)).toEqual([name(1), name(2)]);
      vi.useRealTimers();
    });

    it('tells when it is slow, also while AntTP can not be reached', async () => {
      vi.useFakeTimers();
      const onSlow = vi.fn();
      let isDown = true;
      const mock = anttp({});
      const result = publishComment('blog', 'article.md', 'Hello', undefined, onSlow,
        (async (url: string, init: any) => isDown && url.includes('/commands/') ? respond(502) : mock(url, init)) as any);
      await vi.advanceTimersByTimeAsync(130_000);
      expect(onSlow).toHaveBeenCalledTimes(1);
      isDown = false;
      await vi.advanceTimersByTimeAsync(6_000);
      expect(await result).toMatchObject({ success: true, pending: false });
      vi.useRealTimers();
    });

    it('is pending when the network takes far too long', async () => {
      vi.useFakeTimers();
      const result = publish(anttp({}, { commands: { 1: respond(200, { state: 'RUNNING' }) } }));
      await vi.advanceTimersByTimeAsync(31 * 60_000);
      expect(await result).toEqual({ success: true, pending: true });
      vi.useRealTimers();
    });

    it('stops at any other error', async () => {
      const mock = anttp({}, { onWrite: () => respond(503, 'queue is full') });
      expect((await publish(mock)).error).toContain('503');
      expect(writes(mock)).toHaveLength(1);
    });

    it.each([
      ['no identity', { identity: respond(200, { items: [] }) }, 'found none'],
      ['a broken identity chain', { identity: respond(409) }, 'can\'t be used'],
      ['an older AntTP without /identities', { identity: respond(404) }, '0.27.53'],
      ['an identity that can not be checked', { identity: respond(200, { items: [{ identity: ME, valid: true, key_status: 'unresolved' }] }) }, 'Try again later'],
      ['a rotated key', { identity: respond(200, { items: [{ identity: ME, valid: true, key_status: 'superseded' }] }) }, 'can\'t be used'],
      ['an AntTP that can not sign PNRs', { canSign: false }, '0.27.53']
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
      expect((await publishComment(ME, 'article.md', 'Hello', undefined, undefined, mock as any)).error).toContain('by its name');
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

    it('shows text that can not be rendered as plain text', () => {
      const text = '- '.repeat(MAX_COMMENT_LENGTH / 2);
      const parser = vi.spyOn(Lexer.prototype, 'lex').mockImplementation(() => { throw new RangeError('Maximum call stack size exceeded'); });
      expect(renderComment('- "quoted"')).toBe('<p>- &quot;quoted&quot;</p>');
      parser.mockRestore();
      expect(() => renderComment(text)).not.toThrow();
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
