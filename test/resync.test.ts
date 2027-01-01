import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runQueue} from '../src/widgets/common/resync.ts';
import type {QueueClock, QueueOptions} from '../src/widgets/common/resync.ts';
import type {SyncResult} from '../src/backend/model.ts';

const OPTIONS: QueueOptions = {start: 2, max: 8, retries: 2, backoff: 1000, slowFactor: 3};
const DONE: SyncResult = {synced: 1, failed: 0, limited: 0};
const LIMITED: SyncResult = {synced: 0, failed: 0, limited: 1};

interface Timer {
  at: number;
  resolve: () => void;
}

function virtualTime() {
  let time = 0;
  let timers: Timer[] = [];
  const clock: QueueClock = {
    now: () => time,
    sleep: (milliseconds) => new Promise<void>((resolve) => {
      timers.push({at: time + milliseconds, resolve});
    })
  };
  const settle = async () => {
    for (let turn = 0; turn < 20; turn++) {
      await Promise.resolve();
    }
  };
  const drain = async () => {
    await settle();
    while (timers.length > 0) {
      const at = Math.min(...timers.map((timer) => timer.at));
      const due = timers.filter((timer) => timer.at === at);
      timers = timers.filter((timer) => timer.at !== at);
      time = at;
      due.forEach((timer) => timer.resolve());
      await settle();
    }
  };
  return {clock, drain, elapsed: () => time};
}

function ids(count: number): string[] {
  return Array.from({length: count}, (_value, index) => 'DEMO-' + (index + 1));
}

test('raises the number of parallel requests while the server answers quickly', async () => {
  const time = virtualTime();
  let active = 0;
  let peak = 0;
  let finished = 0;
  const run = async () => {
    peak = Math.max(peak, ++active);
    await time.clock.sleep(100);
    active--;
    return DONE;
  };
  const pending = runQueue(ids(60), run, () => finished++, OPTIONS, time.clock);
  await time.drain();
  assert.deepEqual(await pending, {synced: 60, failed: 0});
  assert.equal(finished, 60);
  assert.equal(peak, 8);
  assert.ok(time.elapsed() < 60 * 100 / 2 / 2);
});

test('halves the parallel requests on a rate limit and tries the issue again', async () => {
  const time = virtualTime();
  const calls: Record<string, number> = {};
  let active = 0;
  let peakAfterLimit = 0;
  let limitedSeen = false;
  const run = async (id: string) => {
    calls[id] = (calls[id] || 0) + 1;
    active++;
    if (limitedSeen) {
      peakAfterLimit = Math.max(peakAfterLimit, active);
    }
    await time.clock.sleep(100);
    active--;
    if (id === 'DEMO-9' && calls[id] === 1) {
      limitedSeen = true;
      return LIMITED;
    }
    return DONE;
  };
  const pending = runQueue(ids(12), run, undefined, OPTIONS, time.clock);
  await time.drain();
  assert.deepEqual(await pending, {synced: 12, failed: 0});
  assert.equal(calls['DEMO-9'], 2);
  assert.ok(peakAfterLimit <= 8);
});

test('counts an issue as failed when the rate limit does not go away', async () => {
  const time = virtualTime();
  let calls = 0;
  const run = async () => {
    calls++;
    await time.clock.sleep(100);
    return LIMITED;
  };
  const pending = runQueue(ids(1), run, undefined, OPTIONS, time.clock);
  await time.drain();
  assert.deepEqual(await pending, {synced: 0, failed: 1});
  assert.equal(calls, 3);
  assert.equal(time.elapsed(), 100 + 1000 + 100 + 2000 + 100);
});

test('goes back to the starting number when the answers become slow', async () => {
  const time = virtualTime();
  let active = 0;
  const later: number[] = [];
  const run = async () => {
    active++;
    if (time.elapsed() >= 1200) {
      later.push(active);
    }
    await time.clock.sleep(active > 4 ? 1000 : 100);
    active--;
    return DONE;
  };
  const pending = runQueue(ids(80), run, undefined, OPTIONS, time.clock);
  await time.drain();
  assert.deepEqual(await pending, {synced: 80, failed: 0});
  assert.ok(later.length > 20);
  assert.ok(Math.max(...later) < OPTIONS.max);
  assert.ok(later.filter((parallel) => parallel <= OPTIONS.start).length > 10);
});

test('stops and reports the error when a request fails as a whole', async () => {
  const time = virtualTime();
  let calls = 0;
  const run = async () => {
    const call = ++calls;
    await time.clock.sleep(100);
    if (call === 3) {
      throw new Error('not connected');
    }
    return DONE;
  };
  const pending = runQueue(ids(50), run, undefined, OPTIONS, time.clock);
  const outcome = pending.then(() => null, (error: Error) => error.message);
  await time.drain();
  assert.equal(await outcome, 'not connected');
  assert.ok(calls < 50);
});

test('finishes at once without issues', async () => {
  assert.deepEqual(await runQueue([], async () => DONE), {synced: 0, failed: 0});
});
