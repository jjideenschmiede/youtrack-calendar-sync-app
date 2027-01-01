export interface QueueOptions {
  start: number;
  max: number;
  retries: number;
  backoff: number;
  slowFactor: number;
}

export interface QueueClock {
  now(): number;
  sleep(milliseconds: number): Promise<void>;
}

export interface QueueResult {
  synced: number;
  failed: number;
}

export interface QueueOutcome {
  synced: number;
  failed: number;
  limited?: number;
}

interface QueueEntry {
  id: string;
  attempts: number;
}

export const DEFAULT_QUEUE: QueueOptions = {start: 6, max: 20, retries: 4, backoff: 2000, slowFactor: 3};

const SYSTEM_CLOCK: QueueClock = {
  now: () => Date.now(),
  sleep: milliseconds => new Promise(resolve => {
    setTimeout(resolve, milliseconds);
  })
};

export function runQueue(
  ids: string[],
  run: (id: string) => Promise<QueueOutcome>,
  onDone: () => void = () => undefined,
  options: QueueOptions = DEFAULT_QUEUE,
  clock: QueueClock = SYSTEM_CLOCK
): Promise<QueueResult> {
  const queue: QueueEntry[] = ids.map(id => ({id, attempts: 0}));
  const result: QueueResult = {synced: 0, failed: 0};
  let limit = Math.max(1, options.start);
  let active = 0;
  let waiting = 0;
  let next = 0;
  let fastest = 0;
  let streak = 0;
  let careful = false;
  let stopped = false;

  return new Promise<QueueResult>((resolve, reject) => {
    const speedUp = () => {
      streak++;
      if (!careful || streak >= limit) {
        limit = Math.min(options.max, limit + 1);
        streak = 0;
      }
    };

    const slowDown = (target: number) => {
      limit = Math.max(1, target);
      streak = 0;
      careful = true;
    };

    const finish = (entry: QueueEntry, outcome: QueueOutcome, duration: number) => {
      const limited = Number(outcome.limited) || 0;
      if (limited > 0) {
        slowDown(Math.floor(limit / 2));
      } else if (fastest > 0 && duration > fastest * options.slowFactor) {
        slowDown(Math.min(limit, options.start));
      } else {
        speedUp();
      }
      if (limited === 0 && (fastest === 0 || duration < fastest)) {
        fastest = duration;
      }
      if (limited > 0 && entry.attempts < options.retries) {
        waiting++;
        return clock.sleep(options.backoff * 2 ** entry.attempts).then(() => {
          waiting--;
          queue.push({id: entry.id, attempts: entry.attempts + 1});
        });
      }
      result.synced += outcome.synced;
      result.failed += outcome.failed + limited;
      onDone();
      return Promise.resolve();
    };

    const fail = (error: unknown) => {
      stopped = true;
      reject(error);
    };

    const launch = (entry: QueueEntry, proceed: () => void) => {
      const started = clock.now();
      active++;
      run(entry.id)
        .then(outcome => {
          active--;
          return finish(entry, outcome, clock.now() - started);
        })
        .then(proceed)
        .catch(fail);
    };

    const pump = () => {
      if (stopped) {
        return;
      }
      while (active < limit && next < queue.length) {
        launch(queue[next++], pump);
      }
      if (active === 0 && waiting === 0 && next >= queue.length) {
        stopped = true;
        resolve(result);
      }
    };

    pump();
  });
}
