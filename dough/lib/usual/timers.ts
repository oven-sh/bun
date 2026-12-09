import { $clock } from "../primitives.ts";
import { $hasJobs, $loaded, $runJob } from "../async.ts";
import { $tellOf } from "../system.ts";
import { $CodedTypeError } from "./coded.ts";
import { $warn } from "./warnings.ts";
import { $isWatching, $ready } from "./watching.ts";

class Timeout {
  isActive = true;
  isLive = true;
  isWaitedFor = true;
  due = 0.5;
  /** Where it is in `timers`, or -1 */
  at: int = -1;
  /** Of those that are due at the same time, the one that has been armed first comes first. */
  turn: int = 0;

  constructor(
    readonly run: (self: Timeout) => void,
    readonly delay: number,
    readonly repeats: boolean,
    readonly id: int,
  ) {}

  ref(): this {
    if (this.at >= 0 && !this.isWaitedFor) waitedFor++;
    this.isWaitedFor = true;
    return this;
  }

  unref(): this {
    if (this.at >= 0 && this.isWaitedFor) waitedFor--;
    this.isWaitedFor = false;
    return this;
  }

  hasRef(): boolean {
    return this.isWaitedFor && this.isLive;
  }

  refresh(): this {
    if (this.isActive) arm(this);
    return this;
  }

  close(): this {
    clearTimeout(this);
    return this;
  }

  [Symbol.toPrimitive](hint?: string): number {
    if (this.isActive) byNumber.set(this.id, this);
    return this.id;
  }

  [Symbol.dispose](): void {
    clearTimeout(this);
  }

  $show(p): void {
    p.addTinted("\x1b[0m\x1b[34m", "Timeout"), p.add(" "), p.tint("\x1b[2m"), p.add("(#");
    p.addTinted("\x1b[33m", "" + this.id), p.addTinted("\x1b[2m", this.repeats ? ", repeats)" : ")");
  }
}

class Immediate {
  isLive = true;
  isWaitedFor = true;

  constructor(
    readonly run: (self: Immediate) => void,
    readonly id: int,
  ) {}

  ref(): this {
    this.isWaitedFor = true;
    return this;
  }

  unref(): this {
    this.isWaitedFor = false;
    return this;
  }

  hasRef(): boolean {
    return this.isWaitedFor && this.isLive;
  }

  [Symbol.toPrimitive](hint?: string): number {
    return this.id;
  }

  [Symbol.dispose](): void {
    this.isLive = false;
  }

  $show(p): void {
    p.add("Immediate (#" + this.id + ")");
  }
}

const timers: Timeout[] = [];
const immediates: Immediate[] = [];
let running: Timeout | null = null;
const ticks: $Step[] = [];
let lastId = 0;

/** Those whose numbers have been asked for */
const byNumber = new Map<int, Timeout>();
let turns = 0, waitedFor = 0;

function isSooner(a: Timeout, b: Timeout): boolean {
  return a.due < b.due || (a.due === b.due && a.turn < b.turn);
}

/** `timers` is a heap, and the place `from` is free. */
function place(t: Timeout, from: int): void {
  let at = from;
  for (; at > 0 && isSooner(t, timers[(at - 1) >> 1]); at = (at - 1) >> 1) (timers[at] = timers[(at - 1) >> 1]).at = at;
  for (let below = at * 2 + 1; below < timers.length; at = below, below = at * 2 + 1) {
    if (below + 1 < timers.length && isSooner(timers[below + 1], timers[below])) below++;
    if (!isSooner(timers[below], t)) break;
    (timers[at] = timers[below]).at = at;
  }
  (timers[at] = t).at = at;
}

function disarm(t: Timeout): void {
  const { at } = t;
  if (at < 0) return;
  const last = timers.pop()!;
  t.at = -1;
  if (t.isWaitedFor) waitedFor--;
  if (last !== t) place(last, at);
}

function arm(t: Timeout): void {
  disarm(t);
  t.isLive = true;
  t.due = $clock(false) + t.delay;
  t.turn = ++turns;
  if (t.isWaitedFor) waitedFor++;
  place(t, timers.push(t) - 1);
}

function inContext<T>(run: Own<(self: T) => void>): (self: T) => void {
  if (!$mentions("node:async_hooks")) return run;
  const context = $context();
  return self => $within(context, () => run(self));
}

let told = "";

function complainOf(delay: number): void {
  "use cold";
  const kind = delay > 0 ? "Overflow" : delay < 0 ? "Negative" : "NaN", what = delay > 0 ? " does not fit into a 32-bit signed integer" : delay < 0 ? " is a negative number" : " is not a number";
  if (told.includes(kind)) return;
  if (kind !== "Overflow") told += kind;
  check(!$str(delay).includes("e"));
  $warn("Timeout" + kind + "Warning", $str(delay) + what + ".\nTimeout duration was set to 1.");
}

function delayIn(delay: number): number {
  if (!(delay >= 0 && delay <= 2147483647)) complainOf(delay);
  return delay >= 1 && delay <= 2147483647 ? Math.trunc(delay) : 1;
}

function start(run: Own<(self: Timeout) => void>, delay: number, repeats: boolean): Timeout {
  const t = new Timeout(inContext<Timeout>(run), delay, repeats, ++lastId);
  arm(t);
  return t;
}

function mustRun(run, name): void {
  if (typeof run !== "function") throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", name + " expects a function");
}

export function setTimeout<A>(run, delay: number = 0, ...args: A): Timeout {
  mustRun(run, "setTimeout");
  return start(self => void $calledLoosely(run, args, self), delayIn(delay), false);
}

export function setInterval<A>(run, delay: number = 0, ...args: A): Timeout {
  mustRun(run, "setInterval");
  return start(self => void $calledLoosely(run, args, self), delayIn(delay), true);
}

export function setImmediate<A>(run, ...args: A): Immediate {
  mustRun(run, "setImmediate");
  const t = new Immediate(inContext<Immediate>(self => void $calledLoosely(run, args, self)), ++lastId);
  immediates.push(t);
  return t;
}

function numbered<T>(given: T): Timeout | undefined {
  if (typeof given !== "number" && typeof given !== "string") return undefined;
  const id = Number(given), found = id === (id | 0) && String(id) === String(given) ? byNumber.get(id | 0) : undefined;
  return found !== undefined && (found === running || found.at >= 0) ? found : undefined;
}

export function clearTimeout<T>(given?: T): void {
  const t = given instanceof Timeout ? given : numbered(given);
  if (t === undefined) return;
  t.isActive = t.isLive = false;
  if (byNumber.size > 0) byNumber.delete(t.id);
  disarm(t);
}

export function clearImmediate<T>(given?: T): void {
  if (given instanceof Immediate) given.isLive = false;
  else clearTimeout(numbered(given));
}

export function clearInterval<T>(given?: T): void {
  clearTimeout(given);
}

export { Timeout as Timer, Timeout as $Timeout, Immediate as $Immediate };

let hasTicks = $mentions("ticks()");
let isForTicks = false;

/** After the job in which they are first needed, Bun looks for them out of turn. */
export function $needsTicks(): void {
  if (!hasTicks) hasTicks = isForTicks = true;
}

export abstract class process$timers {
  static nextTick<A>(run, ...args: A): void {
    $needsTicks();
    if ($mentions("node:async_hooks")) ticks.push($inContext(() => void $calledLoosely(run, args)));
    else ticks.push(() => void $calledLoosely(run, args));
  }
}

export function $sleeping(ms: number): Promise<void> {
  return new Promise<void>(resolve => void start(() => resolve(undefined), ms > 0 ? Math.min(Math.trunc(ms), 2147483647) : 0, false));
}

const soon: Immediate[] = [];
let isForTimers = false;
let upTo = -1.5;

function hasWork(): boolean {
  return immediates.some(it => it.hasRef()) || waitedFor > 0 || ($mentions("watches()") && $isWatching()) || ($mentions("polls()") && $hasErrands());
}

/** Whether there has been one */
function runTask(isAwaited: boolean): boolean {
  if ($mentions("WeakRef")) $letGoOfTargets();
  if ($mentions("FinalizationRegistry")) $tellOfCollected();
  for (;;) {
    const now = soon.shift();
    if (now?.isLive === true) {
      now.isLive = false;
      if ($mentions("process.on")) $guarded(() => now.run(now));
      else now.run(now);
      return true;
    }
    if (now !== undefined) continue;
    const t = timers.length > 0 && timers[0].due <= upTo ? timers[0] : undefined;
    if (t !== undefined) {
      disarm(t);
      running = t;
      if ($mentions("process.on")) $guarded(() => t.run(t));
      else t.run(t);
      running = null;
      if (t.repeats && t.isActive) arm(t);
      else t.isLive = t.at >= 0;
      if (t.at < 0 && byNumber.size > 0 && !$mentions("refresh")) byNumber.delete(t.id);
      return true;
    }
    if ($mentions("process.on") && $heardSignal(0)) return true;
    if (!hasWork() && !(isAwaited && timers.length > 0)) return false;
    if ($mentions("watches()") && isForTimers) {
      const ms = immediates.length > 0 ? 0 : timers.length > 0 ? Math.max(timers[0].due - $clock(false), 0) : -1;
      for (const it of $ready(ms, $mentions("process.on") ? $signals() : -1)) soon.push(new Immediate(self => it.run(), 0));
      upTo = $clock(false);
      isForTimers = false;
      continue;
    }
    if ($mentions("process.on") && isForTimers && immediates.length === 0 && $heardSignal(timers[0].due - $clock(false))) return true;
    if (isForTimers && immediates.length === 0) sleep(timers[0].due - $clock(false));
    if (!isForTimers) soon.push(...immediates.splice(0));
    upTo = isForTimers ? $clock(false) : -1;
    isForTimers = !isForTimers;
  }
}

/** Likewise */
function runNext(isAwaited: boolean = false): boolean {
  $depthAgain(0);
  const tick = isForTicks ? ticks.shift() : undefined;
  if (tick !== undefined) return tick(), true;
  isForTicks = !$hasJobs();
  if (isForTicks && (ticks.length > 0 || ($mentions("process.on") && $toldOfRejections()))) return true;
  return $runJob() || runTask(isAwaited);
}

let hasFailed = false;

/** Bun tells of an error that nothing catches, and goes on until the first module is through. */
function $runBelow(): void {
  try {
    if ($mentions("process.on")) $guarded(() => check(runNext(true)));
    else check(runNext(true));
  } catch (e) {
    check(!$mentions("process.on"));
    $tellOf(e);
    hasFailed = true;
  }
}

export function $$caughtUp(): void {
  isForTicks = true;
  while ($hasJobs() || ticks.length > 0) $runBelow();
  isForTicks = false;
}

function endInFailure(): void {
  while ($hasJobs() || ticks.length > 0) $runBelow();
  check(soon.length === 0 && !immediates.some(it => it.isLive) && !timers.some(it => it.due - $clock(false) < 4));
  process.exit(1);
}

export function $finish(): void {
  $loaded();
  if (hasFailed) endInFailure();
  if ($mentions("process.on")) $runToTheEnd(() => runNext(), hasWork);
  while (runNext());
  if ($mentions("exitCode")) process.exit();
}

let hasWaited = false;

export function $hasWaited(): boolean {
  return hasWaited;
}

/** `await` at the top of the first module: what is due runs below it. */
export function $waitFor<T>(x: Own<T>): Awaited<T> {
  const p = $asPromise(x);
  let isWoken = false;
  hasWaited = true;
  const context = $mentions("node:async_hooks") ? $context() : null;
  p.$wake(() => void (isWoken = true));
  while (!isWoken) $runBelow();
  if ($mentions("node:async_hooks")) $enterContext(context);
  return p.$result();
}

export function $$waitFor(x: unknown): unknown {
  return $waitFor(x);
}

/** What it throws rejects no promise. */
export function $asCallback(run: () => void): void {
  if (!$mentions("process.on")) return run();
  try {
    $guarded(run);
  } catch (e) {
    $uncaught(e);
  }
}

/** These two take no number. */
export function $unheldFor(ms: number, run: Own<() => void>): void {
  arm(new Timeout(inContext<Timeout>(self => run()), ms, false, 0).unref());
}

export function $callSoon<A>(run, ...args: A): void {
  immediates.push(new Immediate(inContext<Immediate>(self => void $calledLoosely(run, args)), 0));
}

/** It comes before what has been given to `setImmediate`. */
export function $asTask(run: Own<() => void>): void {
  soon.push(new Immediate(inContext<Immediate>(self => run()), 0));
}

/** It comes before all other tasks. */
export function $asNextTask(run: Own<() => void>): void {
  soon.unshift(new Immediate(inContext<Immediate>(self => run()), 0));
}

/** It is done in a later turn of the loop. */
export function $offThread<T>(work: () => T): Promise<$Shared<T>> {
  const p = new Promise<$Shared<T>>();
  immediates.push(new Immediate(inContext<Immediate>(self => p.$settleBy((): $Shared<T> => work())), 0));
  return p;
}
