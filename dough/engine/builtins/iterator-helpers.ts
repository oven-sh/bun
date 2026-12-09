"use dough";
import { EMPTY, fixed, stackGuard } from "dough";
import * as E from "../index.ts";
import { attempt, Iter, iterDirect, JSArray, JSObject, method, NativeIterator, Steps, vm } from "../index.ts";
import type { JS } from "../index.ts";
import { callbackFor, checked, thisIterator } from "./iterator.ts";

export const NOT_FLATTENABLE = "GetIteratorFlattenable expects its first argument to be an object";

/** `GetIteratorFlattenable` */
export function flattenable(v: JSObject | string): Iter {
  if (v instanceof JSArray && E.iteratesPlainly(v)) return new E.ArrayIter(v);
  const make = E.getMethod(v, E.symIterator);
  return iterDirect(E.objectOr("Iterator is not an object", make === undefined ? v : E.call0(make, v)));
}

/** Those that are not done, the last one first. */
export function closeQuietly(all: Iter[]): void {
  for (let i = all.length - 1; i >= 0; i--) {
    if (all[i].done) continue;
    all[i].done = true;
    all[i].closeQuietly();
  }
}

/** `IteratorCloseAll` */
export function closeAll(all: Iter[]): void {
  attempt(
    () => {
      for (let i = all.length - 1; i >= 0; i--) {
        if (all[i].done) continue;
        all[i].done = true;
        all[i].close();
      }
    },
    thrown => {
      closeQuietly(all);
      throw thrown;
    },
  );
}

const enum Stage {
  Start,
  Yielded,
  Running,
  Done,
}

const frames = fixed<E.Closure | null>(64, null);
E.asCache(() => void frames.fill(null));

function frameFor(line: u8): E.Closure {
  "use noinline";
  return (frames[line & 63] = E.nativeFrame("<anonymous>", "native:" + line + ":34"));
}

/** What the specification writes as a generator. */
export abstract class Helper extends NativeIterator {
  private stage: Stage = Stage.Start;

  /** `line`: where Bun's script for it is */
  constructor(private readonly line: u8) {
    super(Steps.Helper);
  }

  /** With a frame, which traces show */
  private run<T>(work: () => T): T {
    "use inline";
    const depth = vm.depth, at = (depth + 1) & 0xffff;
    if (at === 0) E.throwRange("Maximum call stack size exceeded.");
    [E.frames[at], E.framePositions[at], vm.depth] = [frames[this.line & 63] ?? frameFor(this.line), 0, at];
    try {
      return work();
    } catch (thrown) {
      vm.depth = at;
      throw E.placed(thrown);
    } finally {
      vm.depth = depth;
    }
  }

  /** Empty at the end. */
  protected abstract advance(): JS | Empty;

  protected abstract underlying(): Iter[];

  /** False if it is done. */
  private enter(): boolean {
    stackGuard();
    if (this.stage === Stage.Running) E.throwType("Generator is executing");
    if (this.stage === Stage.Done) return false;
    this.stage = Stage.Running;
    return true;
  }

  step(): JS | Empty {
    if (!this.enter()) return EMPTY;
    const v = attempt<JS | Empty>(
      () => this.run<JS | Empty>(() => this.advance()),
      thrown => {
        closeQuietly(this.underlying());
        this.stage = Stage.Done;
        throw thrown;
      },
    );
    this.stage = v === EMPTY ? Stage.Done : Stage.Yielded;
    return v;
  }

  close(): void {
    const started = this.stage !== Stage.Start;
    if (!this.enter()) return;
    if (!started) this.stage = Stage.Done;
    try {
      if (started) this.run<void>(() => closeAll(this.underlying()));
      else closeAll(this.underlying());
    } finally {
      this.stage = Stage.Done;
    }
  }
}

abstract class Over extends Helper {
  constructor(
    protected readonly source: Iter,
    line: u8,
  ) {
    super(line);
  }

  protected underlying(): Iter[] {
    return [this.source];
  }
}

abstract class Calling extends Over {
  private count = 0;
  constructor(
    source: Iter,
    private readonly callback: JSObject,
  ) {
    super(source, 19);
  }

  protected resultFor(value: JS): JS {
    return E.call2(this.callback, undefined, value, this.count++);
  }
}

class Mapping extends Calling {
  protected advance(): JS | Empty {
    const v = this.source.step();
    return v === EMPTY ? v : this.resultFor(v);
  }
}

class Filtering extends Calling {
  protected advance(): JS | Empty {
    for (;;) {
      const v = this.source.step();
      if (v === EMPTY || E.toBoolean(this.resultFor(v))) return v;
    }
  }
}

class Flattening extends Calling {
  private inner: Iter | null = null;

  protected underlying(): Iter[] {
    const inner = this.inner;
    return inner === null ? [this.source] : [this.source, inner];
  }

  protected advance(): JS | Empty {
    for (;;) {
      const inner = this.inner;
      const v = inner === null ? EMPTY : inner.step();
      if (v !== EMPTY) return v;
      const outer = this.source.step();
      if (outer === EMPTY) return EMPTY;
      this.inner = flattenable(E.objectOr(NOT_FLATTENABLE, this.resultFor(outer)));
    }
  }
}

class Taking extends Over {
  constructor(
    source: Iter,
    private remaining: number,
  ) {
    super(source, 38);
  }

  protected advance(): JS | Empty {
    if (this.remaining-- > 0) return this.source.step();
    closeAll(this.underlying());
    return EMPTY;
  }
}

class Dropping extends Over {
  constructor(
    source: Iter,
    private remaining: number,
  ) {
    super(source, 38);
  }

  protected advance(): JS | Empty {
    for (; this.remaining > 0; this.remaining--) if (!this.source.skip()) return EMPTY;
    return this.source.step();
  }
}

class Chunking extends Over {
  constructor(
    source: Iter,
    private readonly size: u32,
  ) {
    super(source, 27);
  }

  protected advance(): JS | Empty {
    const chunk = E.newArray([]);
    while (chunk.length < this.size && !this.source.done) {
      const v = this.source.step();
      if (v !== EMPTY) chunk.push(v);
    }
    return chunk.length > 0 ? chunk : EMPTY;
  }
}

class Sliding extends Over {
  private readonly window: JSArray = E.newArray([]);
  constructor(
    source: Iter,
    private readonly size: u32,
    private readonly allowsPartial: boolean,
  ) {
    super(source, 38);
  }

  protected advance(): JS | Empty {
    if (this.source.done) return EMPTY;
    for (let v = this.source.step(); v !== EMPTY; v = this.source.step()) {
      if (this.window.length === this.size) this.window.elems.shift();
      this.window.push(v);
      if (this.window.length === this.size) return E.newArray(this.window.elems.slice());
    }
    return this.allowsPartial && this.window.length > 0 && this.window.length < this.size ? this.window : EMPTY;
  }
}

function limitOf(name: string, v: JS): number {
  const n = E.toNumber(v);
  if (n !== n) E.throwRange("Iterator.prototype." + name + " argument must not be NaN.");
  if (n <= -1 || (n > 9007199254740991 && n !== Infinity)) E.throwRange("Iterator.prototype." + name + " argument must be non-negative safe integer or +Infinity");
  return Math.trunc(n);
}

function sizeOf(name: string, v: JS): u32 {
  const requires = "Iterator.prototype." + name + " requires that first argument be ";
  if (typeof v !== "number" || !Number.isInteger(v)) E.throwType(requires + "an integral Number.");
  if (v < 1 || v > 4294967295) E.throwRange(requires + "between 1 and 2**32 - 1.");
  return v >>> 0;
}

function allowsPartial(v: JS): boolean {
  if (v !== undefined && v !== "only-full" && v !== "allow-partial") E.throwType('Iterator.prototype.windows requires that second argument be "only-full" or "allow-partial".');
  return v === "allow-partial";
}

export function installHelpers(proto: JSObject): void {
  const helpers = E.newProto(proto);
  E.realm.intrinsics.set("IteratorHelper.prototype", helpers);
  E.installSteps(Steps.Helper, helpers, "Iterator Helper");
  method(helpers, "return", 0, self => {
    if (!(self instanceof Helper)) E.throwType("|this| should be an iterator helper");
    self.close();
    return E.resultObject(undefined, true);
  });
  const calling = (name: Atom, make: Own<(source: Iter, callback: JSObject) => Helper>): void => {
    method(proto, name, 1, (self, args) => {
      const o = thisIterator(name, self);
      const f = callbackFor(name, o, args.at(0));
      return make(iterDirect(o), f);
    });
  };
  const limited = (name: Atom, make: Own<(source: Iter, limit: number) => Helper>): void => {
    method(proto, name, 1, (self, args) => {
      const o = thisIterator(name, self);
      const limit = checked(o, () => limitOf(name, args.at(0)));
      return make(iterDirect(o), limit);
    });
  };
  method(proto, "chunks", 1, (self, args) => {
    const o = thisIterator("chunks", self);
    const size = checked(o, () => sizeOf("chunks", args.at(0)));
    return new Chunking(iterDirect(o), size);
  });
  limited("drop", (source, limit) => new Dropping(source, limit));
  calling("filter", (source, f) => new Filtering(source, f));
  calling("flatMap", (source, f) => new Flattening(source, f));
  calling("map", (source, f) => new Mapping(source, f));
  limited("take", (source, limit) => new Taking(source, limit));
  method(proto, "windows", 1, (self, args) => {
    const o = thisIterator("windows", self);
    const size = checked(o, () => sizeOf("windows", args.at(0)));
    const partial = checked(o, () => allowsPartial(args.at(1)));
    return new Sliding(iterDirect(o), size, partial);
  });
}
