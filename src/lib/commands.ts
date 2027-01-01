import { ApiError, apiFetch, apiUrl } from './api';

/** How often to check whether a write has reached the network. It is slower after a while. */
const POLL_MS = 500;
const SLOW_AFTER_MS = 2 * 60_000;
const SLOW_POLL_MS = 5000;
/** How long nothing may change before it is no longer checked. Large uploads can take longer than this in all. */
const STOP_AFTER_MS = 30 * 60_000;

/** A write that AntTP has queued, as its API shows it. */
interface Command {
  state: 'WAITING' | 'RUNNING' | 'COMPLETED' | 'ABORTED' | 'FAILED';
  stage?: string | null;
  attempt?: number;
  max_attempts?: number;
  progress?: { stored: number; total: number } | null;
  error?: { kind?: string; message?: string } | null;
}

export interface Progress {
  /** What the first unfinished write is doing, e.g. `PAYING`. */
  stage?: string;
  attempt?: number;
  maxAttempts?: number;
  /** Chunks of that write that are stored, out of `total`. */
  stored?: number;
  total?: number;
  /** Milliseconds since the writes are followed. */
  elapsed: number;
}

/** `local` is for writes that are only kept by the local AntTP, which have no commands. */
export type Outcome =
  | { state: 'stored' }
  | { state: 'local' }
  | { state: 'failed'; error: string }
  | { state: 'unknown'; error: string };

const STAGES: Record<string, string> = {
  OFFLINE: 'waiting for AntTP to connect to the network',
  QUEUED: 'queued',
  BLOCKED: 'waiting for earlier writes',
  BATCHING: 'preparing the payment',
  QUOTING: 'getting prices',
  PAYING: 'waiting for the payment',
  CHECKING_PAYMENT: 'checking the payment',
  STORING: 'storing on the network',
  RETRYING: 'waiting to try again'
};

/** What a write is doing, e.g. `storing on the network (2 of 5 chunks stored)`. */
export function describeProgress({ stage, stored, total, attempt, maxAttempts }: Progress): string {
  const details = [
    ...(total ? [`${stored} of ${total} chunks stored`] : []),
    ...((attempt ?? 0) > 1 ? [`attempt ${attempt} of ${maxAttempts}`] : [])
  ];
  return (STAGES[stage ?? ''] ?? 'sending to the network') + (details.length > 0 ? ` (${details.join(', ')})` : '');
}

/** Waits until the writes with these command IDs have finished. `onProgress` is called after each check. */
export async function followCommands(
  ids: string[],
  onProgress: (progress: Progress) => void = () => {},
  fetchFn: typeof fetch = fetch
): Promise<Outcome> {
  if (ids.length === 0) return { state: 'local' };

  let waiting = ids;
  let unknown = '';
  let elapsed = 0;
  let changedAt = 0;
  let last = '';
  let known: Omit<Progress, 'elapsed'> = {};
  while (true) {
    const unfinished: { id: string; command?: Command }[] = [];
    for (const id of waiting) {
      const command = await getCommand(id, fetchFn);
      if (command === 'refused') {
        return { state: 'unknown', error: 'IMIM is no longer allowed to check its progress' };
      } else if (command === 'unlisted') {
        // e.g. AntTP was restarted
        unknown ||= 'AntTP no longer lists it';
      } else if (command?.state === 'FAILED') {
        const error = command.error?.message ?? 'AntTP gave no reason';
        if (command.error?.kind !== 'UNRESOLVED') return { state: 'failed', error };
        // paid for, or maybe, and kept by AntTP to be finished later
        unknown = `it may be paid for, and AntTP will try to finish it when it next starts: ${error}`;
      } else if (command?.state !== 'COMPLETED' && command?.state !== 'ABORTED') {
        // aborted ones are the same as the last successful write, so they are stored too
        unfinished.push({ id, command });
      }
    }
    if (unfinished.length === 0) return unknown ? { state: 'unknown', error: unknown } : { state: 'stored' };

    const current = JSON.stringify(unfinished);
    // one that can't be checked for now has not changed
    if (current !== last && unfinished.every(({ command }) => command)) {
      last = current;
      changedAt = elapsed;
    }
    if (elapsed - changedAt >= STOP_AFTER_MS) return { state: 'unknown', error: 'nothing has changed for 30 minutes' };

    waiting = unfinished.map(({ id }) => id);
    const command = unfinished.find(({ command }) => command)?.command;
    if (command) {
      known = {
        stage: command.stage ?? undefined,
        attempt: command.attempt,
        maxAttempts: command.max_attempts,
        stored: command.progress?.stored,
        total: command.progress?.total
      };
    }
    // also when nothing could be checked, so that callers can tell that it is slow
    onProgress({ ...known, elapsed });
    const delay = elapsed >= SLOW_AFTER_MS ? SLOW_POLL_MS : POLL_MS;
    await new Promise((resolve) => setTimeout(resolve, delay));
    elapsed += delay;
  }
}

/** A command, or why there is none. Undefined if it could not be checked for now. */
async function getCommand(id: string, fetchFn: typeof fetch): Promise<Command | 'unlisted' | 'refused' | undefined> {
  try {
    const res = await apiFetch(apiUrl('commands', id), { headers: { 'accept': 'application/json' } }, fetchFn);
    if (res.status === 404) return 'unlisted';
    return res.ok ? await res.json() : undefined;
  } catch (e) {
    return e instanceof ApiError && e.reason !== 'network' ? 'refused' : undefined;
  }
}
