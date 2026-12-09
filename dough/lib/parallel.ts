import * as P from "./primitives.ts";

export function $addTo(bytes: Uint8Array, at: int, more: u64): u64 {
  for (;;) {
    const old = P.$atomicLoad(bytes, at, 3);
    if (P.$compareExchange(bytes, at, 3, old, wrapU64(old + more)) === old) return old;
  }
}

function lowerTo(bytes: Uint8Array, at: int, value: u64): void {
  for (let old = P.$atomicLoad(bytes, at, 3); value < old; old = P.$atomicLoad(bytes, at, 3)) P.$compareExchange(bytes, at, 3, old, value);
}

/** In milliseconds. A thread takes more items at a time if it is done with them sooner. */
const BRIEF = 0.01;

type Failure = { at: int; thrown: unknown };

/** In `state`: the next item, the first that has thrown, how many have. The results stay with the thread, whose collector sees them, until it is done. */
function work<R>(state: Uint8Array, most: int, results: R[], failures: Failure[], task: (i: u32) => R): void {
  "use parallel";
  const made: R[] = [];
  const starts: u32[] = [];
  let i = 0;
  let step = 1;
  let since = most > 1 ? P.$clock(false) : 0;
  try {
    for (;;) {
      i = int($addTo(state, 0, u64(step)));
      const end = Math.min(i + step, int(P.$atomicLoad(state, 8, 3)));
      if (i >= end) break;
      for (; i < end; i++) {
        if (!P.$holdsAddress<R>()) {
          P.$vecPut<R>(results, i, task(i));
          continue;
        }
        made.push(task(i));
        starts.push(i);
      }
      if (most === 1) continue;
      const now = P.$clock(false);
      step = now - since < BRIEF ? Math.min(step * 2, most) : now - since > 4 * BRIEF ? (step + 1) >>> 1 : step;
      since = now;
    }
  } catch (thrown) {
    lowerTo(state, 8, u64(i));
    P.$vecPut<Failure>(failures, int($addTo(state, 16, 1n)), { at: i, thrown });
  }
  while (made.length > 0) P.$vecPut<R>(results, P.$vecPop(starts), P.$vecPop(made));
}

function inParallel<R>(count: u32, task: (i: u32) => R): R[] {
  const state = new Uint8Array(24);
  store64(state, 8, u64(count));
  const results: R[] = [];
  const failures: Failure[] = [];
  P.$vecReserve(results, count);
  P.$vecReserve(failures, 255);
  $beforeTasks();
  $beforeFork();
  work(state, Math.max(count >>> 8, 1), results, failures, task);
  $afterTasks();
  P.$vecClaim(results, count);
  P.$vecClaim(failures, int(load64(state, 16)));
  for (const f of failures) if (u64(f.at) === load64(state, 8)) throw f.thrown;
  return results;
}

export function parallel<T, R>(items: T[], task: (item: T, i: u32) => R): R[] {
  return inParallel<R>(items.length, i => task(items[i], i));
}

export function parallelFor<R>(count: u32, task: (i: u32) => R): R[] {
  return inParallel<R>(count, task);
}

function attempt<R>(made: R[], task: (i: u32) => R, i: u32): void {
  "use attempt";
  try {
    made.push(task(i));
  } catch {}
}

declare function $keepsPerThread(): boolean;

/**
 * In `state`: the next item, the first whose result does not count, the first that has been given up.
 * That can have left anything half done, and a `PerThread` can have led it to what its thread has made before.
 */
function tryToWork<R>(state: Uint8Array, results: R[], task: (i: u32) => R): void {
  "use parallel";
  const made: R[] = [];
  const starts: u32[] = [];
  for (;;) {
    const i = int($addTo(state, 0, 1n));
    if (i >= int(P.$atomicLoad(state, 8, 3))) break;
    if (P.$isTask()) attempt(made, task, i);
    if (made.length > starts.length) {
      starts.push(i);
      continue;
    }
    lowerTo(state, 16, u64(i));
    lowerTo(state, 8, u64($keepsPerThread() ? (starts.at(0) ?? i) : i));
  }
  while (made.length > 0) P.$vecPut<R>(results, P.$vecPop(starts), P.$vecPop(made));
}

export function parallelOrAlone<R extends Copy>(count: u32, task: (i: u32) => R): R[] {
  const state = new Uint8Array(24);
  const results: R[] = [];
  P.$vecReserve(results, count);
  for (let alone = 1; results.length < count; ) {
    const from = results.length;
    const givenUp = int(load64(state, 16));
    const to = givenUp > from ? givenUp : count;
    if (to - from > 1 && !P.$isTask()) {
      store64(state, 0, u64(from));
      store64(state, 8, u64(to));
      store64(state, 16, u64(to));
      $beforeTasks();
      $beforeFork();
      tryToWork(state, results, task);
      $afterTasks();
      P.$vecClaim(results, int(load64(state, 8)));
    }
    alone = results.length - from > alone ? 1 : alone * 2;
    for (const end = Math.min(results.length + alone, count); results.length < end; ) results.push(task(results.length));
  }
  return results;
}

export function parallelOwn<T, R>(items: Own<T[]>, task: (item: Own<T>, i: u32) => R): R[] {
  return inParallel<R>(items.length, i => task(P.$moveHere<T>(items, i), i));
}

export function $inParts<T, A>(a: Own<A>, length: usize, size: u32, task: (part: A, from: usize) => void): A {
  check(size > 0);
  inParallel<u8>(Math.ceil(length / size), i => {
    task(P.$lendPart<T, A>(a, i * size, Math.min(size, length - i * size)), i * size);
    return 0;
  });
  return a;
}

export function parallelParts<A>(a: Own<A>, size: u32, task: (part: A, from: usize) => void): A {
  return a.$inParts(size, task);
}
