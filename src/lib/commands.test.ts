import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { describeProgress, followCommands } from './commands';

const respond = (status: number, body: unknown = {}) => ({ ok: status < 400, status, json: async () => body });

/** AntTP that answers each check of a command with the next of its responses, and then repeats the last. */
function anttp(commands: Record<string, any[]>) {
  return vi.fn(async (url: string) => {
    const responses = commands[url.replace('//v1.rest.api/commands/', '')];
    const response = responses.length > 1 ? responses.shift() : responses[0];
    if (response instanceof Error) throw response;
    return typeof response === 'number' ? respond(response) : respond(200, response);
  }) as any;
}

describe('commands', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is local when there are no commands', async () => {
    const mock = anttp({});
    expect(await followCommands([], undefined, mock)).toEqual({ state: 'local' });
    expect(mock).not.toHaveBeenCalled();
  });

  it('shows the progress until every write is stored', async () => {
    const onProgress = vi.fn();
    const result = followCommands(['1', '2'], onProgress, anttp({
      1: [{ state: 'WAITING', stage: 'QUEUED' }, { state: 'RUNNING', stage: 'STORING', progress: { stored: 2, total: 5 } }, { state: 'COMPLETED' }],
      2: [{ state: 'COMPLETED' }]
    }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(await result).toEqual({ state: 'stored' });
    expect(onProgress.mock.calls.map(([progress]) => describeProgress(progress))).toEqual([
      'queued', 'storing on the network (2 of 5 chunks stored)'
    ]);
  });

  it('shows retries', () => {
    expect(describeProgress({ stage: 'RETRYING', attempt: 2, maxAttempts: 6, elapsed: 0 })).toBe('waiting to try again (attempt 2 of 6)');
    expect(describeProgress({ stage: 'NEW_STAGE', elapsed: 0 })).toBe('sending to the network');
  });

  it('is stored when it was skipped as a duplicate', async () => {
    expect(await followCommands(['1'], undefined, anttp({ 1: [{ state: 'ABORTED', stage: 'DUPLICATE' }] }))).toEqual({ state: 'stored' });
  });

  it('fails with the error of the write', async () => {
    const mock = anttp({ 1: [{ state: 'FAILED', error: { kind: 'UNRECOVERABLE', message: 'no funds' } }] });
    expect(await followCommands(['1'], undefined, mock)).toEqual({ state: 'failed', error: 'no funds' });
  });

  it('is unknown when it is no longer listed, or may be paid for', async () => {
    expect(await followCommands(['1'], undefined, anttp({ 1: [404] }))).toMatchObject({ state: 'unknown' });
    const unresolved = anttp({ 1: [{ state: 'FAILED', error: { kind: 'UNRESOLVED', message: 'timed out' } }] });
    expect(await followCommands(['1'], undefined, unresolved)).toEqual({ state: 'unknown', error: expect.stringContaining('timed out') });
  });

  it('goes on when it could not be checked for a moment', async () => {
    const mock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(respond(200, { state: 'allowed' }))
      .mockResolvedValueOnce(respond(502))
      .mockResolvedValue(respond(200, { state: 'COMPLETED' }));
    const result = followCommands(['1'], undefined, mock as any);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await result).toEqual({ state: 'stored' });
  });

  it('reports the time and the last known progress while it can not be checked', async () => {
    const onProgress = vi.fn();
    const result = followCommands(['1'], onProgress, anttp({
      1: [{ state: 'RUNNING', stage: 'STORING', progress: { stored: 2, total: 5 } }, 502, { state: 'COMPLETED' }]
    }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(await result).toEqual({ state: 'stored' });
    expect(onProgress.mock.calls.map(([{ stored, elapsed }]) => [stored, elapsed])).toEqual([[2, 0], [2, 500]]);
  });

  it('is unknown when IMIM is no longer allowed to check it', async () => {
    const mock = vi.fn(async (url: string) => {
      if (url.endsWith('/permissions')) return respond(200, { origin: 'anttp://imim', state: 'undecided' });
      throw new TypeError('Failed to fetch');
    });
    expect(await followCommands(['1'], undefined, mock as any)).toEqual({ state: 'unknown', error: expect.stringContaining('no longer allowed') });
  });

  it('gives up when nothing changes for long, but not while there is progress', async () => {
    let stored = 0;
    let isStuck = false;
    const mock = vi.fn(async () => respond(200, { state: 'RUNNING', progress: { stored: isStuck ? stored : stored++, total: 1e6 } }));
    let outcome: unknown;
    followCommands(['1'], undefined, mock as any).then((result) => (outcome = result));
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(outcome).toBeUndefined();
    isStuck = true;
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    expect(outcome).toMatchObject({ state: 'unknown' });
  });
});
