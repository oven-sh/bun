import { AbortController, AbortSignal } from "./abort.ts";
import { $AbortError, $CodedTypeError, $isOutOfRange, $mustBe } from "./coded.ts";
import { $listener, $setting, $Sleeper, Readable } from "./streams.ts";

class Made {
  constructor(readonly value: unknown) {}
}

/** Null, if nothing comes of the item */
type Later = Promise<Made | null>;
type Step = (item: unknown, signal: AbortSignal) => Later;
type Items = AsyncGenerator<unknown>;

const OVER = new Made(undefined);

function heed(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw new $AbortError(signal.reason);
}

class Mapping {
  readonly queue: Later[] = [];
  readonly taker = new $Sleeper();
  readonly giver = new $Sleeper();
  isDone = false;
  private running = 0;

  constructor(
    private readonly most: number,
    private readonly room: number,
    readonly signal: AbortSignal,
  ) {}

  private get isFull(): boolean {
    return this.running >= this.most || this.queue.length >= this.room;
  }

  mayGoOn(): void {
    if (!this.isDone && !this.isFull) this.giver.wake();
  }

  private after(hasFailed: boolean): void {
    this.isDone ||= hasFailed;
    this.running--;
    this.mayGoOn();
  }

  private add(result: Later): void {
    result.then(() => this.after(false), () => this.after(true));
    this.queue.push(result);
  }

  private async drain(it: Items, step: Own<Step>): Promise<void> {
    try {
      for (let next = await it.next(); !next.done; next = await it.next()) {
        if (this.isDone) return;
        heed(this.signal);
        this.running++;
        this.add(step(next.value, this.signal));
        this.taker.wake();
        if (!this.isDone && this.isFull) await this.giver.sleep();
      }
      const over: Later = new Promise<Made | null>();
      over.$accept(OVER);
      this.queue.push(over);
    } finally {
      await $$closed(it);
    }
  }

  async pump(it: Items, step: Own<Step>): Promise<void> {
    try {
      await this.drain(it, step);
    } catch (e) {
      const failed: Later = new Promise<Made | null>();
      failed.$fail(e);
      this.add(failed);
    }
    this.isDone = true;
    this.taker.wake();
  }
}

async function* mappedBy(work: Mapping, source: Readable, step: Own<Step>): Items {
  work.pump(source[Symbol.asyncIterator](), step);
  try {
    for (;;) {
      while (work.queue.length > 0) {
        const made = await work.queue[0];
        if (made === OVER) return;
        heed(work.signal);
        if (made !== null) yield made.value;
        work.queue.shift();
        work.mayGoOn();
      }
      await work.taker.sleep();
    }
  } finally {
    work.isDone = true;
    work.giver.wake();
  }
}

function signalIn(options): AbortSignal | undefined {
  if ($isDynamic(options)) $leaveClosed("What is asked of this stream is not known");
  return $setting(options, "signal");
}

function wholeFrom(least: number, name: string, given: number): number {
  const n = Math.floor(given);
  if (!Number.isInteger(n)) $isOutOfRange(name, "an integer", n);
  if (n < least || n > 9007199254740991) $isOutOfRange(name, ">= " + $str(least) + " && <= 9007199254740991", n);
  return n;
}

function mapped(source: Readable, options, step: Own<Step>): Items {
  const signal = signalIn(options) ?? new AbortController().signal, most = wholeFrom(1, "options.concurrency", $setting(options, "concurrency") ?? 1);
  return mappedBy(new Mapping(most, most + wholeFrom(0, "options.highWaterMark", $setting(options, "highWaterMark") ?? most - 1), signal), source, step);
}

function mustBeFunction(f): void {
  if ($kindOf(f) !== $Kind.Function) $asMade(f, it => void ($kindOf(it) === $Kind.Function || $mustBe("fn", "of type function or an instance of AsyncFunction", f)));
}

function called(f, item: unknown, signal: AbortSignal) {
  return $calledWith(f, item, (i: int): $Shared<{ signal: AbortSignal }> => ({ signal }), 2);
}

function kept<F extends Copy>(source: Readable, f: F, options, wanted: boolean): Items {
  mustBeFunction(f);
  return mapped(source, options, async (item, signal): Later => (!!(await called(f, item, signal)) === wanted ? new Made(item) : null));
}

function countOf(given): number {
  const count = Number(given);
  if (count < 0) $isOutOfRange("number", ">= 0", count);
  return count || 0;
}

async function* between(source: Readable, from: number, to: number, signal: AbortSignal | undefined): Items {
  heed(signal);
  const it = source[Symbol.asyncIterator]();
  let at = 0;
  try {
    for (let next = await it.next(); !next.done; next = await it.next()) {
      heed(signal);
      if (at >= from && at < to) yield next.value;
      if (++at >= to) return;
    }
  } finally {
    await $$closed(it);
  }
}

async function* itemsOf<S>(source: Own<S>): Items {
  const it = $$asyncIterator(source);
  try {
    for (let next = await it.next(); !next.done; next = await it.next()) yield next.value;
  } finally {
    await $$closed(it);
  }
}

async function* flattened(outer: Items): Items {
  try {
    for (let next = await outer.next(); !next.done; next = await outer.next()) {
      const inner = next.value as Items;
      try {
        for (let item = await inner.next(); !item.done; item = await inner.next()) yield item.value;
      } finally {
        await $$closed(inner);
      }
    }
  } finally {
    await $$closed(outer);
  }
}

async function firstOf(it: Items): Later {
  const next = await it.next();
  if (next.done) return null;
  await $$closed(it);
  return new Made(next.value);
}

function applied<A>(f, ...args: A) {
  return $calledLoosely(f, args, undefined);
}

async function reduced<F extends Copy>(source: Readable, f: F, first: Made | null, signal: AbortSignal | undefined): Promise<unknown> {
  mustBeFunction(f);
  if (signal?.aborted === true) source.once("error", $listener(() => {})).destroy(new $AbortError(signal.reason)), heed(signal);
  const own = new AbortController(), it = source[Symbol.asyncIterator]();
  let sum = first;
  try {
    for (let next = await it.next(); !next.done; next = await it.next()) {
      heed(signal);
      sum = new Made(sum === null ? next.value : await applied(f, sum.value, next.value, { signal: own.signal }));
    }
    if (sum === null) throw new $CodedTypeError("ERR_MISSING_ARGS", "Reduce of an empty stream requires an initial value");
    return sum.value;
  } finally {
    await $$closed(it);
    if ($mentions("signal")) own.abort();
  }
}

export abstract class Readable$operators {
  drop(count, options?): Readable {
    return Readable.from(between(this, countOf(count), Infinity, signalIn(options)));
  }

  take(count, options?): Readable {
    return Readable.from(between(this, 0, countOf(count), signalIn(options)));
  }

  filter<F extends Copy>(f: F, options?): Readable {
    return Readable.from(kept(this, f, options, true));
  }

  map<F extends Copy>(f: F, options?): Readable {
    mustBeFunction(f);
    return Readable.from(mapped(this, options, async (item, signal): Later => new Made(await called(f, item, signal))));
  }

  flatMap<F extends Copy>(f: F, options?): Readable {
    mustBeFunction(f);
    return Readable.from(flattened(mapped(this, options, async (item, signal): Later => new Made(itemsOf(await called(f, item, signal))))));
  }

  async forEach<F extends Copy, O>(f: F, options?: Own<O>): Promise<void> {
    mustBeFunction(f);
    await mapped(this, options, async (item, signal): Later => (await called(f, item, signal), null)).next();
  }

  async some<F extends Copy, O>(f: F, options?: Own<O>): Promise<boolean> {
    return (await firstOf(kept(this, f, options, true))) !== null;
  }

  async every<F extends Copy, O>(f: F, options?: Own<O>): Promise<boolean> {
    return (await firstOf(kept(this, f, options, false))) === null;
  }

  async find<F extends Copy, O>(f: F, options?: Own<O>): Promise<unknown> {
    return (await firstOf(kept(this, f, options, true)))?.value;
  }

  reduce<F extends Copy, A>(f: F, ...rest: A): Promise<unknown> {
    if (!$isTuple(rest)) $leaveClosed("It is not known whether there is a first value");
    if (rest.length === 0) return reduced(this, f, null, undefined);
    return reduced(this, f, new Made(rest[0]), rest.length > 1 ? signalIn(rest[1]) : undefined);
  }
}
