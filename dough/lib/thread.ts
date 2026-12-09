import { $forgetCopies } from "./string.ts";
import * as P from "./primitives.ts";
import * as C from "./calls.ts";
import { $beforeFirstThread, $beforeFork, $beforeThreads, $expectJobs } from "./heap.ts";
import { check } from "./number.ts";

/** It stands for all that other threads can have done. */
export function $meanwhile(): void {
  "use noinline";
  P.$spin();
}

/** A thread may be taking its next job, which is a good time to collect. */
function $mayRest(): void {
  "use noinline";
  P.$spin();
}

function seen<T extends Copy>(value: T): T {
  "use inline";
  $meanwhile();
  return value;
}

/** What is stored comes after all that has been written so far. What is loaded tells nothing about anything else. */
export abstract class Relaxed {
  static load<T extends Copy>(a: Each<T>, i: int): T {
    "use inline";
    return P.$typedPeekNow(a, i);
  }

  static store<T extends Copy>(a: Each<T>, i: int, value: T): void {
    "use inline";
    P.$typedStoreNow(a, i, value);
  }

  static exchange<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    return P.$typedExchangeNow(a, i, value);
  }

  static compareExchange<T extends Copy>(a: Each<T>, i: int, expected: T, value: T): T {
    "use inline";
    $mayRest();
    return P.$typedReplaceNow(a, i, expected, value);
  }

  static add<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    $mayRest();
    const old = P.$typedAddNow(a, i, value);
    void ((old + value) as T);
    return old;
  }

  static sub<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    const old = P.$typedSubNow(a, i, value);
    void ((old - value) as T);
    return old;
  }

  static and<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    return P.$typedAndNow(a, i, value);
  }

  static or<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    return P.$typedOrNow(a, i, value);
  }

  static xor<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    return P.$typedXorNow(a, i, value);
  }
}

/** And what is loaded comes with all that was written before it was. */
export abstract class Ordered {
  static load<T extends Copy>(a: Each<T>, i: int): T {
    "use inline";
    return seen(P.$typedLoadNow(a, i));
  }

  static store<T extends Copy>(a: Each<T>, i: int, value: T): void {
    "use inline";
    Ordered.exchange(a, i, value);
  }

  static exchange<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    return seen(Relaxed.exchange(a, i, value));
  }

  static compareExchange<T extends Copy>(a: Each<T>, i: int, expected: T, value: T): T {
    "use inline";
    return seen(Relaxed.compareExchange(a, i, expected, value));
  }

  static add<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    return seen(Relaxed.add(a, i, value));
  }

  static sub<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    return seen(Relaxed.sub(a, i, value));
  }

  static and<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    return seen(Relaxed.and(a, i, value));
  }

  static or<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    return seen(Relaxed.or(a, i, value));
  }

  static xor<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    return seen(Relaxed.xor(a, i, value));
  }
}

export abstract class Atomics {
  static load<T extends Copy>(a: Each<T>, i: int): T {
    "use inline";
    return Ordered.load(a, i);
  }

  static store<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    Ordered.exchange(a, i, value);
    return value;
  }

  static exchange<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    return Ordered.exchange(a, i, value);
  }

  static compareExchange<T extends Copy>(a: Each<T>, i: int, expected: T, value: T): T {
    "use inline";
    return Ordered.compareExchange(a, i, expected, value);
  }

  static add<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    return seen(P.$typedAddNow(a, i, value));
  }

  static sub<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    return seen(P.$typedSubNow(a, i, value));
  }

  static and<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    return Ordered.and(a, i, value);
  }

  static or<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    return Ordered.or(a, i, value);
  }

  static xor<T extends Copy>(a: Each<T>, i: int, value: T): T {
    "use inline";
    return Ordered.xor(a, i, value);
  }
}

/** What has been loaded so far comes with all that was written before it was. */
export function catchUp(): void {
  "use inline";
  $meanwhile();
}

export function addressOfElement<T extends Copy>(a: Each<T>, i: int): u64 {
  "use inline";
  return P.$typedAddress(a, i);
}

/** It may be over sooner. False if the time is up. */
export function waitWhile(words: Each<u32>, i: int, value: u32, ns: i64 = -1n): boolean {
  let result: int;
  if (ns < 0n) {
    result = C.$waitAt(addressOfElement(words, i), 128, value);
  } else {
    const time = new BigInt64Array(2);
    time[0] = ns / 1000000000n;
    time[1] = ns % 1000000000n;
    result = C.$waitAtFor(addressOfElement(words, i), 128, value, time);
  }
  $meanwhile();
  return result !== -110;
}

export function wakeUp(words: Each<u32>, i: int, count: i32): void {
  C.$wakeAt(addressOfElement(words, i), 129, count);
}

/** For a loop that waits. */
export function spin(): void {
  P.$spin();
  $meanwhile();
}

export function isWithThreads(): boolean {
  "use inline";
  return P.$isTogether();
}

/** This one included */
export function mostThreads(): u16 {
  return P.$mayHaveThreads() ? Math.min(Math.max(P.$crewSize(), 1), 1024) : 1;
}

export function expectJobs(): void {
  $expectJobs();
}

export class Threads {
  private readonly left: Inline<Uint32Array, 1> = new Uint32Array(1);
  private failure: Error | null = null;

  /** False if there is no thread to be had. */
  start(work: Own<(all: Threads) => void>): boolean {
    if (!P.$isTogether()) return false;
    if (P.$threads() === 0) $beforeFork();
    if (!P.$hire()) return false;
    if (P.$threads() === 0) $beforeFirstThread();
    Atomics.add(this.left, 0, 1);
    begin(this, work);
    return true;
  }

  /** It waits until all threads have ended. */
  alone(run: () => void): void {
    "use first";
    if (!P.$isTogether()) return without(run);
    this.$join();
    P.$part();
    try {
      without(run);
    } finally {
      check(P.$comeTogether());
    }
  }

  $run(work: Own<(all: Threads) => void>): void {
    try {
      work(this);
    } catch (e) {
      check(e instanceof Error);
      this.failure = e;
    }
    if (Atomics.sub(this.left, 0, 1) === 1) wakeUp(this.left, 0, 1);
  }

  $join(): void {
    for (let left = Atomics.load(this.left, 0); left !== 0; left = Atomics.load(this.left, 0)) waitWhile(this.left, 0, left);
  }

  $tell(): void {
    const failure = this.failure;
    if (failure !== null) throw failure;
  }
}

function without(run: () => void): void {
  "use alone";
  run();
}

function begin(all: Threads, work: Own<(all: Threads) => void>): void {
  "use thread";
  all.$run(work);
}

export function makeConstants(): void {
  "use all gates";
}

export function withThreads(run: (all: Threads) => void): void {
  "use together";
  "use standstill";
  makeConstants();
  $beforeThreads();
  const all = new Threads(), isFirst = P.$comeTogether();
  try {
    run(all);
  } finally {
    all.$join();
    if (isFirst) P.$part();
    if (isFirst) $forgetCopies();
  }
  all.$tell();
}

export function inThreads(count: u16, run: Own<(i: u32) => void>): void {
  withThreads(all => {
    for (let i = 0; i < count; i++) if (!all.start(() => run(i))) run(i);
  });
}
