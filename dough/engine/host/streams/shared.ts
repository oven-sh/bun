"use dough";
import { EMPTY } from "dough";
import * as E from "../../index.ts";
import { JSObject, JSPromise, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { isRingFull, outOfMemory } from "../limits.ts";
import { errorWithCode, newError } from "../system.ts";

export function invalidState(why: string): JSObject {
  return errorWithCode(realm.typeErrorProto, "ERR_INVALID_STATE", "Invalid state: " + why);
}

export function typeError(message: string): JSObject {
  return newError(message, realm.typeErrorProto);
}

export function invalidThis(name: string): never {
  throw errorWithCode(realm.typeErrorProto, "ERR_INVALID_THIS", 'Value of "this" must be of type ' + name);
}

export function fulfilled(value: JS = undefined): JSPromise {
  const promise = E.newPromise();
  promise.fulfill(value);
  return promise;
}

export function resolved(value: JS): JSPromise {
  const promise = E.newPromise();
  promise.resolve(value);
  return promise;
}

export function rejected(reason: JS): JSPromise {
  const promise = E.newPromise();
  promise.reject(reason);
  return promise;
}

export function handled(promise: JSPromise): JSPromise {
  if (promise.state === E.State.Rejected) promise.react(NOBODY);
  promise.handled = true;
  return promise;
}

export function failQuietly(promise: JSPromise, reason: JS): JSPromise {
  promise.handled = true;
  if (promise.state === E.State.Pending) promise.reject(reason);
  return promise;
}

export function promiseFrom(steps: () => JSPromise): JSPromise {
  return E.attempt(steps, thrown => rejected(thrown));
}

class Nobody extends E.Reaction {
  settled(value: JS, isRejected: boolean): void {}
}
const NOBODY = new Nobody();

class Next extends E.Reaction {
  readonly promise: JSPromise = E.newPromise();

  constructor(private readonly make: (value: JS, isRejected: boolean) => JS) {
    super();
  }

  settled(value: JS, isRejected: boolean): void {
    E.attempt(
      () => this.promise.resolve(this.make(value, isRejected)),
      thrown => this.promise.reject(thrown),
    );
  }
}

/** A promise for what `make` makes of the outcome */
export function afterwards(promise: JSPromise, make: Own<(value: JS, isRejected: boolean) => JS>): JSPromise {
  const next = new Next(make);
  promise.react(next);
  return next.promise;
}

export function then(promise: JSPromise, make: Own<(value: JS) => JS>): JSPromise {
  return afterwards(promise, (value, isRejected) => {
    if (isRejected) throw value;
    return make(value);
  });
}

class Todo extends E.Reaction {
  constructor(private readonly todo: () => void) {
    super();
  }

  settled(value: JS, isRejected: boolean): void {
    E.attempt(this.todo, thrown => E.host.report(thrown));
  }
}

export function soon(todo: Own<() => void>): void {
  E.enqueue(E.inThisContext(new Todo(todo)), undefined, false);
}

/** Null if it is done already. Empty if whoever does it is going to tell. */
export type Outcome = JSPromise | null | Empty;

export function follow(outcome: Outcome, then: E.Reaction): void {
  if (outcome instanceof JSPromise && outcome.state !== E.State.Fulfilled) outcome.react(then);
  else if (outcome !== EMPTY) E.enqueue(E.inThisContext(then), undefined, false);
}

export function outcomeOf(call: () => JS): JSPromise | null {
  return E.attempt<JSPromise | null>(
    () => {
      const result = call();
      return !(result instanceof JSObject) ? null : result instanceof JSPromise && result.isPristine() ? result : resolved(result);
    },
    thrown => rejected(thrown),
  );
}

const MOST_LINKS = 200;
let links = 0;

/** A chain of streams can be longer than the stack is deep. */
export function isTooLinked(): boolean {
  return links >= MOST_LINKS;
}

export function acrossLink<T>(body: () => T): T {
  links++;
  try {
    return body();
  } finally {
    links--;
  }
}

export function nowOrSoon(todo: Own<() => void>): void {
  if (isTooLinked()) soon(todo);
  else acrossLink(todo);
}

/** First come, first served */
export class Line<T> implements Value {
  private items: (T | undefined)[] = [];
  private head: u32 = 0;

  get length(): int {
    return this.items.length - this.head;
  }

  push(item: T): void {
    if (this.items.length >= E.MAX_LIST_LENGTH) E.throwRange("Out of memory");
    this.items.push(item);
  }

  get first(): T | undefined {
    return this.head < this.items.length ? this.items[this.head] : undefined;
  }

  shift(): T | undefined {
    const head = this.head;
    if (head >= this.items.length) return undefined;
    const item = this.items[head];
    this.items[head] = undefined;
    this.head = head + 1;
    if (this.head === this.items.length) {
      this.items.length = this.head = 0;
    } else if (head >= 1024 && head * 2 >= this.items.length) {
      this.items.splice(0, this.head);
      this.head = 0;
    }
    return item;
  }

  keepFirst(): void {
    this.items.length = Math.min(this.head + 1, this.items.length);
  }

  clear(): void {
    this.items = [];
    this.head = 0;
  }
}

/** Without a function that tells the size, it is 1. */
export class Sized implements Value {
  private readonly values = new Line<JS>();
  private readonly sizes = new Line<number>();
  total: number = 0;

  get length(): int {
    return this.values.length;
  }

  get first(): JS {
    return this.values.first;
  }

  /** A place is kept for the end. */
  get isFull(): boolean {
    return isRingFull(this.values.length + 1, 16);
  }

  pushOne(value: JS): void {
    if (this.isFull) throw outOfMemory();
    this.values.push(value);
    this.total++;
  }

  push(value: JS, size: number): void {
    if (!(size >= 0) || size === Infinity) E.throwRange("The queuing strategy's chunk size must be a non-negative, finite number");
    if (this.isFull) throw outOfMemory();
    this.values.push(value);
    this.sizes.push(size);
    this.total += size;
  }

  shift(): JS {
    this.total = Math.max(this.total - (this.sizes.shift() ?? 1), 0);
    return this.values.shift();
  }

  clear(): void {
    this.values.clear();
    this.sizes.clear();
    this.total = 0;
  }
}

export function dictionary(v: JS, complaint: string): JSObject | null {
  return v instanceof JSObject ? v : v == null ? null : E.throwType(complaint);
}

export function callbackOf(from: JSObject | null, name: Atom, owner: string): JS {
  const v = from?.getProp(name);
  return v === undefined || E.isCallable(v) ? v : E.throwType("The " + owner + "'s '" + name + "' property must be a function");
}

export class Strategy implements Value {
  constructor(
    readonly mark: number | null,
    readonly size: JS,
  ) {}

  static of(v: JS, complaint: string = "The queuing strategy must be an object"): Strategy {
    const from = dictionary(v, complaint);
    const mark = from?.getProp("highWaterMark");
    return new Strategy(mark === undefined ? null : E.toNumber(mark), callbackOf(from, "size", "queuing strategy"));
  }

  markOr(otherwise: number): number {
    const mark = this.mark;
    if (mark === null) return otherwise;
    return mark >= 0 ? mark : E.throwRange("The queuing strategy's highWaterMark must be a non-negative, non-NaN number");
  }
}

export function wholeNumber(v: JS): number {
  const n = E.toNumber(v);
  const whole = Math.trunc(n) + 0;
  return whole >= 0 && whole <= 9007199254740991
    ? whole
    : E.throwType("Value " + E.toStr(n) + " is outside the range [0, 9007199254740991]");
}
