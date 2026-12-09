"use dough";
import { EMPTY } from "dough";
import * as E from "../index.ts";
import { Args, attempt, Iter, JSObject, method, P } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { closeAll, closeQuietly, flattenable, NOT_FLATTENABLE, Helper } from "./iterator-helpers.ts";

const NOT_ITERABLE = "Iterator.concat expects all arguments to be iterable";

class Sequence extends Helper {
  private at = 0;
  private inner: Iter | null = null;

  constructor(
    private readonly iterables: JSObject[],
    private readonly methods: JSObject[],
  ) {
    super(22);
  }

  protected underlying(): Iter[] {
    const inner = this.inner;
    return inner === null ? [] : [inner];
  }

  protected advance(): JS | Empty {
    for (;;) {
      const inner = this.inner;
      const v = inner === null ? EMPTY : inner.step();
      if (v !== EMPTY || this.at === this.iterables.length) return v;
      const i = this.at++;
      this.inner = E.iterDirect(E.objectOr(NOT_ITERABLE, E.call0(this.methods[i], this.iterables[i])));
    }
  }
}

function concat(self: JS, args: Args): JS {
  const iterables: JSObject[] = [];
  const methods: JSObject[] = [];
  for (let i = 0; i < args.length; i++) {
    const item = E.objectOr("Iterator.concat expects all arguments to be objects", args.at(i));
    const make = E.callableOr(NOT_ITERABLE, item.getProp(E.symIterator));
    iterables.push(item);
    methods.push(make);
  }
  return new Sequence(iterables, methods);
}

const enum Until {
  Shortest,
  Longest,
  Strict,
}

class Zip extends Helper {
  constructor(
    private readonly sources: Iter[],
    private readonly until: Until,
    private readonly padding: JS[],
    /** Null for arrays. */
    private readonly keys: Key[] | null,
  ) {
    super(28);
  }

  protected underlying(): Iter[] {
    return this.sources.slice();
  }

  /** Whether that is the end of all. */
  private ended(i: int): boolean {
    if (this.until === Until.Longest) return this.sources.every(s => s.done);
    if (this.until === Until.Shortest) {
      closeAll(this.underlying());
      return true;
    }
    let same = i === 0;
    for (let k = 1; same && k < this.sources.length; k++) same = !this.sources[k].skip();
    if (!same) E.throwType("Iterator.zip strict mode requires all iterables to have the same number of elements");
    return true;
  }

  protected advance(): JS | Empty {
    if (this.sources.length === 0) return EMPTY;
    const values = E.newArray([]);
    for (let i = 0; i < this.sources.length; i++) {
      const source = this.sources[i];
      const wasDone = source.done;
      const v = wasDone ? EMPTY : source.step();
      if (v === EMPTY && !wasDone && this.ended(i)) return EMPTY;
      values.elems.push(v === EMPTY ? this.padding[i] : v);
    }
    const keys = this.keys;
    if (keys === null) return values;
    const result = new E.PlainObject(E.rootShape(null), Math.min(keys.length, 64));
    for (let i = 0; i < keys.length; i++) result.append(keys[i], values.elems[i] as JS, P.All);
    return result;
  }
}

class Options implements Value {
  readonly until: Until;
  readonly padding: JSObject | undefined;

  constructor(v: JS) {
    const options = v === undefined ? undefined : E.objectOr("Expected object or null for options argument", v);
    const mode = options?.getProp("mode");
    if (mode !== undefined && mode !== "shortest" && mode !== "longest" && mode !== "strict") E.throwType('Expected "shortest", "longest" or "strict" for options.mode');
    const padding = mode === "longest" ? options?.getProp("padding") : undefined;
    this.until = mode === "longest" ? Until.Longest : mode === "strict" ? Until.Strict : Until.Shortest;
    this.padding = padding === undefined ? undefined : E.objectOr("Expected options.padding to be an object", padding);
  }
}

function closingOnFailure(open: () => Iter[], body: () => void): void {
  attempt(body, thrown => {
    closeQuietly(open());
    throw thrown;
  });
}

function expectIterable(v: JSObject): Iter {
  const open = v.getProp(E.symIterator);
  if (!E.isCallable(open)) E.throwType("Symbol.iterator is not " + (open == null ? "defined" : "callable"));
  return E.iterDirect(E.objectOr("Iterator is not an object", E.call0(open, v)));
}

function zip(self: JS, args: Args): JS {
  const iterables = E.objectOr("Iterator.zip expects its first argument to be an object", args.at(0));
  const options = new Options(args.at(1));
  const sources: Iter[] = [];
  const padding: JS[] = [];
  const input = expectIterable(iterables);
  closingOnFailure(
    () => [input].concat(sources),
    () => {
      for (let v = input.step(); v !== EMPTY; v = input.step()) sources.push(flattenable(E.objectOr(NOT_FLATTENABLE, v)));
      const pads = options.padding === undefined ? null : E.iterate(options.padding);
      while (padding.length < sources.length) {
        const v = pads === null || pads.done ? EMPTY : pads.step();
        padding.push(v === EMPTY ? undefined : v);
      }
      if (pads !== null && !pads.done) pads.close();
    },
  );
  return new Zip(sources, options.until, padding, null);
}

function zipKeyed(self: JS, args: Args): JS {
  const iterables = E.objectOr("Iterator.zipKeyed expects its first argument to be an object", args.at(0));
  const options = new Options(args.at(1));
  const sources: Iter[] = [];
  const padding: JS[] = [];
  const keys: Key[] = [];
  closingOnFailure(
    () => sources.slice(),
    () => {
      for (const key of iterables.ownKeys()) {
        const p = iterables.getOwn(key);
        const v = p.value !== EMPTY && (p.flags & P.Enumerable) !== 0 ? iterables.getProp(key) : undefined;
        if (v === undefined) continue;
        keys.push(key);
        sources.push(flattenable(E.objectOr(NOT_FLATTENABLE, v)));
      }
      for (const key of keys) padding.push(options.padding?.getProp(key));
    },
  );
  return new Zip(sources, options.until, padding, keys);
}

export function installJoint(c: JSObject): void {
  method(c, "concat", 0, concat);
  method(c, "zip", 1, zip);
  method(c, "zipKeyed", 1, zipKeyed);
}
