/**
 * Single-flight refresh plus BroadcastChannel coordination across tabs.
 * Does not decide logout. Callers still classify 401 vs 503.
 */

export type RefreshOutcome = 'session' | 'none' | 'transient';

const CHANNEL_NAME = 'nodexpro-auth-refresh';
const LOCK_NAME = 'nodexpro-auth-refresh';

let inflight: Promise<RefreshOutcome> | null = null;
let channel: BroadcastChannel | null = null;
let channelBound = false;
let remoteInFlight = false;
const remoteWaiters: Array<(outcome: RefreshOutcome) => void> = [];

function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      channel = null;
    }
  }
  return channel;
}

function hasNavigatorLocks(): boolean {
  return Boolean(typeof navigator !== 'undefined' && navigator.locks?.request);
}

function bindChannel(ch: BroadcastChannel): void {
  if (channelBound) return;
  channelBound = true;
  ch.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as { type?: string; outcome?: RefreshOutcome } | null;
    if (data?.type === 'refresh-start') {
      remoteInFlight = true;
      return;
    }
    if (data?.type !== 'refresh-done') return;
    remoteInFlight = false;
    const outcome: RefreshOutcome =
      data.outcome === 'session' || data.outcome === 'none' || data.outcome === 'transient'
        ? data.outcome
        : 'transient';
    const waiters = remoteWaiters.splice(0, remoteWaiters.length);
    for (const waiter of waiters) waiter(outcome);
  });
}

function waitForRemoteRefresh(timeoutMs: number): Promise<RefreshOutcome | null> {
  if (!remoteInFlight) return Promise.resolve(null);
  return new Promise((resolve) => {
    const onDone = (outcome: RefreshOutcome) => {
      clearTimeout(timer);
      resolve(outcome);
    };
    const timer = setTimeout(() => {
      const index = remoteWaiters.indexOf(onDone);
      if (index >= 0) remoteWaiters.splice(index, 1);
      resolve(null);
    }, timeoutMs);
    remoteWaiters.push(onDone);
  });
}

async function withLock<T>(run: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks?.request) return run();
  return locks.request(LOCK_NAME, { mode: 'exclusive' }, () => run());
}

export async function refreshAccessTokenSingleFlight(
  perform: () => Promise<RefreshOutcome>,
): Promise<RefreshOutcome> {
  if (inflight) return inflight;
  const ch = getChannel();
  if (ch) bindChannel(ch);
  inflight = (async () => {
    if (!hasNavigatorLocks() && ch) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const remote = await waitForRemoteRefresh(4_000);
    if (remote) return remote;
    return withLock(async () => {
      try {
        ch?.postMessage({ type: 'refresh-start' });
        const outcome = await perform();
        ch?.postMessage({ type: 'refresh-done', outcome });
        return outcome;
      } catch {
        ch?.postMessage({ type: 'refresh-done', outcome: 'transient' });
        return 'transient';
      }
    });
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

export function isRefreshInFlight(): boolean {
  return inflight != null;
}
