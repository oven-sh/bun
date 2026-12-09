import { $sleep } from "./calls.ts";
import { $clock } from "./primitives.ts";

export type $Step = () => void;
/** To the compiler, a type of its own for each `T`. */
export type $StepOf<T> = () => void;

const jobs: $Step[] = [];
let nextJob = 0;

export function queueMicrotask(job: Own<$Step>): void {
  jobs.push(job);
}

export function $later(step: Own<$Step>): void {
  jobs.push(step);
}

export function $enqueue(step: Own<$Step>): void {
  jobs.push(step);
}

export class $Rejection {
  isHandled = false;
  constructor(readonly reason: unknown) {}
}

export const $rejections: $Rejection[] = [];

export function $runJobs(): void {
  while (nextJob < jobs.length) {
    jobs[nextJob++]();
    if (nextJob < 1024 || nextJob * 2 < jobs.length) continue;
    jobs.splice(0, nextJob);
    nextJob = 0;
  }
  jobs.length = 0;
  nextJob = 0;
  for (let r = $rejections.shift(); r !== undefined; r = $rejections.shift()) if (!r.isHandled) throw r.reason;
}

export function $hasJobs(): boolean {
  return nextJob < jobs.length;
}

/** Whether there has been one */
export function $runJob(): boolean {
  if (nextJob < jobs.length) return jobs[nextJob++](), true;
  $runJobs();
  return false;
}

export function drainMicrotasks(): void {
  $runJobs();
}

/** What it queues is run before this returns, and nothing else is. */
export function $apart(work: () => void): void {
  const waiting = jobs.splice(nextJob), rejected = $rejections.splice(0);
  try {
    work();
    $runJobs();
  } finally {
    jobs.push(...waiting);
    $rejections.push(...rejected);
  }
}

class Timer {
  constructor(
    private readonly due: number,
    private run: $Step | null,
  ) {}
}

const timers: Timer[] = [];

export function setTimeout(run: Own<$Step>, delay: number = 0): Timer {
  const t = new Timer($clock(false) + (delay >= 1 && delay <= 2147483647 ? Math.trunc(delay) : 1), run);
  let i = timers.length;
  while (i > 0 && timers[i - 1].due > t.due) i--;
  timers.splice(i, 0, t);
  return t;
}

export function clearTimeout(t: Timer): void {
  t.run = null;
}

export function sleep(ms: number): void {
  const due = $clock(false) + ms;
  const time = new BigInt64Array(2);
  for (let left = ms; left > 0; left = due - $clock(false)) {
    time[1] = i64(Math.ceil(Math.min(left, 999) * 1e6));
    $sleep(time);
  }
}

let isLoaded = false;

/** After an exception that nothing has caught. What the modules have not set cannot be left to a job. */
export function $runLastJobs(): void {
  check(isLoaded || jobs.length === 0);
  $runJobs();
}

export function $loaded(): void {
  isLoaded = true;
}

export function $finish(): void {
  $loaded();
  $runJobs();
  for (let t = timers.shift(); t !== undefined; t = timers.shift()) {
    const run = t.run;
    if (run === null) continue;
    sleep(t.due - $clock(false));
    run();
    $runJobs();
  }
}

declare function $mayHave<T>(name: string): boolean;
declare function $isUsual(): boolean;

export class Promise<T> {
  private value: T | Empty = EMPTY;
  private rejection: $Rejection | null = null;
  private first: $Step | null = null;
  private others: Gc<$Step[]> | null = null;
  private settled = false;

  constructor(start?: (resolve: (value: Own<T>) => void, reject: (reason: unknown) => void) => void) {
    if (start === undefined) return;
    try {
      start(
        (value: Own<T>) => this.$resolve(value),
        (reason: unknown) => this.$fail(reason),
      );
    } catch (e) {
      this.$fail(e);
    }
  }

  static resolve<U>(value: Own<U>): Promise<U> {
    return $resolved(value);
  }

  private then(): void {}

  private wakeAll(): void {
    "use noinline";
    this.settled = true;
    if (this.first !== null) jobs.push(this.first);
    if (this.others !== null) for (const w of this.others) jobs.push(w);
    this.first = this.others = null;
  }

  $start(step: $Step): void {
    step();
  }

  $resolve(value: Own<T>): void {
    if ($mayHave<T>("then")) $refuse("JavaScript would wait for this if it is a promise or has 'then'");
    if (this.settled) return;
    this.value = value;
    this.wakeAll();
  }

  $fail(reason: unknown): void {
    if (this.settled) return;
    this.rejection = new $Rejection(reason);
    if (this.first === null) $rejections.push(this.rejection);
    this.wakeAll();
  }

  $wake(step: Own<$Step>): void {
    if (this.rejection !== null) this.rejection.isHandled = true;
    if (this.settled) jobs.push(step);
    else if (this.first === null) this.first = step;
    else (this.others ??= []).push(step);
  }

  /** What `await` gives. A value that has one owner can be awaited once. */
  $result(): T {
    if (this.rejection !== null) throw this.rejection.reason;
    if ($isCopy<T>()) return this.value as T;
    const value = this.value;
    this.value = EMPTY;
    return value as T;
  }
}

export function $resolved<T>(value: Own<T>): Promise<T> {
  const p = new Promise<T>();
  p.$resolve(value);
  return p;
}

export class Generator<T> {
  private step: $StepOf<T> | null = null;
  private item: T | Empty = EMPTY;
  private failure: unknown | Empty = EMPTY;
  private isClosing = false;
  private hasBegun = false;
  /** It goes through a collection, and has no `return`. */
  $staysOpen = false;

  $start(step: Own<$StepOf<T>>): void {
    this.step = step;
  }

  $yield(item: Own<T>): void {
    this.item = item;
  }

  $finish(): void {
    this.step = null;
  }

  $fail(reason: unknown): void {
    this.step = null;
    this.failure = reason;
  }

  $next(): boolean {
    if ($isUsual()) this.hasBegun = true;
    const depth = $isUsual() ? $depthHere() : 0;
    this.step?.();
    if ($isUsual()) $depthAgain(depth);
    const failure = this.failure;
    this.failure = EMPTY;
    if (failure !== EMPTY) throw failure;
    return this.goesOn();
  }

  private goesOn(): boolean {
    return this.step !== null;
  }

  /** Asked after each `yield`. */
  $returns(): boolean {
    const isClosing = this.isClosing;
    this.isClosing = false;
    return isClosing;
  }

  /** For a loop that is left early. */
  $close(): void {
    this.isClosing = true;
    this.$next();
  }

  $cur(): T {
    const item = this.item;
    this.item = EMPTY;
    return item as T;
  }

  next(): { readonly value: T; readonly done: false } | { readonly value: undefined; readonly done: true } {
    return this.$next() ? { value: this.$cur(), done: false } : { value: undefined, done: true };
  }
}
