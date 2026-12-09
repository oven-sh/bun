"use dough";
import { EMPTY } from "dough";
import * as E from "../index.ts";
import { Args, attempt, Iter, JSObject, JSPromise, Reaction, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { newFrom } from "./array.ts";

const enum Waits {
  Result,
  Element,
  Mapped,
  Closing,
}

class Filling extends Reaction {
  private n = 0;
  private waits: Waits = Waits.Result;
  private failure: JS = undefined;

  constructor(
    readonly promise: JSPromise,
    readonly a: JSObject,
    readonly source: Iter | JSObject,
    /** If the source is no iterator. */
    readonly length: int,
    readonly mapper: JS,
    readonly receiver: JS,
  ) {
    super();
  }

  private wait(what: Waits, value: JS): void {
    this.waits = what;
    E.recallContext(E.vm.depth, value);
    E.awaitFor(value, this);
  }

  advance(): void {
    const source = this.source;
    if (source instanceof Iter) this.wait(Waits.Result, E.call0(source.next, source.iterator));
    else if (this.n < this.length) this.wait(Waits.Element, E.getIndex(source, this.n));
    else this.finish();
  }

  private finish(): void {
    E.setLength(this.a, this.n);
    this.promise.resolve(this.a);
  }

  private close(reason: JS): void {
    const source = this.source;
    if (!(source instanceof Iter)) return this.promise.reject(reason);
    this.failure = reason;
    attempt(
      () => {
        const method = E.getMethod(source.iterator, "return");
        if (method === undefined) this.promise.reject(reason);
        else this.wait(Waits.Closing, E.call0(method, source.iterator));
      },
      () => this.promise.reject(reason),
    );
  }

  /** False if it has to be mapped first. */
  private store(value: JS): boolean {
    if (this.mapper !== undefined && this.waits !== Waits.Mapped) {
      this.wait(Waits.Mapped, E.call2(this.mapper, this.receiver, value, this.n));
      return false;
    }
    E.createIndex(this.a, this.n, value);
    this.n++;
    return true;
  }

  private use(awaited: JS): void {
    const found = this.waits === Waits.Result ? E.valueOfResult(E.expectResult(awaited)) : awaited;
    if (found === EMPTY) return this.finish();
    const value: JS = found;
    const stored = attempt(
      () => this.store(value),
      thrown => {
        this.close(thrown);
        return false;
      },
    );
    if (!stored) return;
    if (this.source instanceof Iter && realm.promiseMethods.areIntact()) E.announce(this.source.next, undefined);
    this.advance();
  }

  settled(value: JS, rejected: boolean): void {
    if (this.waits === Waits.Closing) return this.promise.reject(this.failure);
    if (rejected) return this.waits === Waits.Mapped ? this.close(value) : this.promise.reject(value);
    attempt(
      () => this.use(value),
      thrown => this.promise.reject(thrown),
    );
  }
}

const NO_OBJECT = "Only objects can be wrapped by async-from-sync wrapper";

function methodOf(items: JS, key: E.JSSymbol): JS {
  const f = E.getV(items, key);
  if (f == null || E.isCallable(f)) return f ?? undefined;
  const property = "the property of the first argument, items[" + key.description + "]";
  E.throwType("Array.fromAsync requires that " + property + ", when exists, be a function");
}

function start(promise: JSPromise, c: JS, items: JS, mapper: JS, receiver: JS): Filling {
  if (mapper !== undefined) E.callableOr("Array.fromAsync requires that the second argument, when provided, be a function", mapper);
  if (items == null) E.throwType(String(items) + " is not an object");
  const asyncMethod = methodOf(items, E.symAsyncIterator);
  const method = asyncMethod ?? methodOf(items, E.symIterator);
  if (method === undefined) {
    const o = E.toObject(items);
    const n = E.lengthOf(o);
    return new Filling(promise, newFrom(c, n), o, n, mapper, receiver);
  }
  const wrapped = (): E.Iter => E.asyncFromSync(E.iterDirect(E.objectOr(NO_OBJECT, E.call0(method, items))));
  const it = asyncMethod !== undefined ? E.iterFrom(items, method) : wrapped();
  return new Filling(promise, newFrom(c, -1), it, 0, mapper, receiver);
}

export function fromAsync(self: JS, args: Args): JS {
  const promise = E.newPromise();
  attempt(
    () => start(promise, self, args.at(0), args.at(1), args.at(2)).advance(),
    thrown => promise.reject(thrown),
  );
  return promise;
}
