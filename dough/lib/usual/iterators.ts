export type IteratorYieldResult<T> = { readonly value: T; readonly done: false };
export type IteratorReturnResult<R> = { readonly value: R; readonly done: true };
export type IteratorResult<T, R = undefined> = IteratorYieldResult<T> | IteratorReturnResult<R>;

/** `asker`: see `Asker` in compiler/calls.ts */
export function $itemsIn<T>(x: T, asker: int): $ItemOf<T>[] {
  return $firstOf(x, Number.MAX_SAFE_INTEGER, asker, true);
}

export function $mustHaveEntries(x: unknown): void {
  if (x == null) throw new TypeError((x === null ? "null" : "undefined") + " is not an object");
  if (typeof x === "number" || typeof x === "boolean") notIterable(x, 1);
}

export function $objectsIn<T>(x: T, asker: int): unknown[] {
  if (!$isAllItsOwn(x) && !$is<Generator<unknown>>(x)) return $itemsIn<unknown>(x, asker);
  const all: unknown[] = [];
  for (const item of $overMade<unknown>(x, asker)) {
    all.push(item);
    if (item === null || (typeof item !== "object" && typeof item !== "function" && typeof item !== "symbol")) break;
  }
  return all;
}

export declare function $isIterable(x): boolean;
declare function $is<T>(x: unknown): boolean;

function notIterable<T>(it: T, asker: int): void {
  if (asker === 3 && it == null) return;
  if (asker === 2) throw new TypeError("Spread syntax requires ...iterable" + (it == null ? " not be null or undefined" : "[Symbol.iterator] to be a function"));
  if (asker === 3) throw new TypeError("Type error");
  if ($throwsUnknown() && !(asker === 1 && it != null)) throw new TypeError($unknownMessage());
  check(asker === 1 && it != null);
  throw new TypeError((typeof it === "boolean" ? (it ? "true" : "false") : typeof it === "number" ? "number" : typeof it === "bigint" || typeof it === "symbol" ? "value" : "{}") + " is not iterable");
}

/** The program could tell when it is asked for the next item. */
function mustBeQuiet<T>(it: T): void {
  check($hasMember(it, "$staysOpen") ? it.$staysOpen : $kindOf(it) !== $Kind.Instance && $kindOf(it) !== $Kind.Object && $kindOf(it) !== $Kind.Error);
}

/** `yield*` has not passed that on. */
export function $$unheard(x, sent: unknown, isThrown: boolean): void {
  if (isThrown || sent !== undefined) $asMade(x, it => mustBeQuiet(it));
  if (isThrown) cannotThrow();
}

function handedOn<T>(item: Own<T>): T {
  return item;
}

function* handingOn<T, S>(source: S): Generator<T> {
  for (const item of source) yield handedOn<$ItemOf<S>>(item);
}

function* noItems<T>(): Generator<T> {}

/** One item at a time */
function cursorFor(it: unknown, asker: int): unknown {
  if (asker === 1 && (it === null || (typeof it !== "object" && typeof it !== "function"))) throw new TypeError("Iterator result interface is not an object.");
  return it;
}

export function $overMade<T>(x: T, asker: int): Generator<$ItemOf<T>> {
  return $asMade(x, (it): Generator<$ItemOf<T>> => {
    if ($isUntyped() && $methodAside(it, "@@iterator") !== undefined) return $cursorIn($call0($methodAside(it, "@@iterator"), it));
    if ($isUntyped() && $fits<Generator<$ItemOf<T>>>(it)) return it;
    if ($hasMember(it, "$shape") && $isIterable(it)) return $cursorIn(cursorFor(it[Symbol.iterator](), asker));
    if ($isIterable(it)) return handingOn(it);
    notIterable(it, asker);
    return noItems();
  }, "Iterable Function Record Error", (): Generator<$ItemOf<T>> => ($methodBeside(x, "@@iterator") !== undefined ? $cursorIn($call0($methodBeside(x, "@@iterator"), x)) : (notIterable(x, asker), noItems())));
}

export function $firstOf<T>(x: T, count: int, asker: int, isCalm: boolean): $ItemOf<T>[] {
  const all: $ItemOf<T>[] = [];
  $asMade(x, it => {
    if ($isUntyped() && $methodAside(it, "@@iterator") !== undefined) return void all.push(...$cursorIn($call0($methodAside(it, "@@iterator"), it)).take(count));
    if (!$isIterable(it)) return notIterable(it, asker);
    if (!isCalm) mustBeQuiet(it);
    for (const item of it) {
      if (all.length < count) all.push(item);
      if (all.length >= count) break;
    }
  }, "Iterable Function Record Error", () => ($methodBeside(x, "@@iterator") !== undefined ? void all.push(...$cursorIn($call0($methodBeside(x, "@@iterator"), x)).take(count)) : notIterable(x, asker)));
  return all;
}

export function* $generatorOver<T, S>(source: S): Generator<T> {
  for (const item of source) yield item;
}

/** A generator that is taken for one of another type */
export function $generatorFor<T, S>(source: Generator<S>): Generator<T> {
  const made = new Generator<T>();
  made.hasBegun = true;
  made.$staysOpen = source.$staysOpen;
  if ($$isSentTo(source)) made.$lacksThrow = source.$lacksThrow;
  if ($mentions("%iterators")) made.$site = source.$site;
  made.$start(() => {
    try {
      if ($$isSentTo(source)) {
        const { sent, isThrown } = made;
        made.sent = undefined;
        made.isThrown = false;
        const step = made.$returns() ? source.return$1(made.result) : isThrown ? source.throw(sent) : source.next(sent);
        if (step.done) made.$give(step.value), made.$finish();
        else made.$yield(step.value);
      } else if (made.$returns()) source.$leave(), made.$finish();
      else if (source.$next()) made.$yield(source.$cur());
      else made.$finish();
    } catch (e) {
      made.$fail(e);
    }
  });
  return made;
}

function* overOwn<T, S>(source: Own<S>): Generator<T> {
  for (const item of source) yield item;
}

function staying<T>(made: Generator<T>, site: i32 = 0): Generator<T> {
  made.$staysOpen = true;
  if ($mentions("%iterators")) made.$site = site;
  return made;
}

function siteFor<S>(source: S): i32 {
  return $kindOf(source) === $Kind.List || $kindOf(source) === $Kind.Typed ? -1 : $kindOf(source) === $Kind.Map ? -2 : $kindOf(source) === $Kind.Set ? -3 : typeof source === "string" ? -4 : $classNameOf(source) === "URLSearchParams" ? -8 : 0;
}

/** What goes through a collection, as an object that can be kept */
export function $lasting<S>(cursor: Own<S>): Generator<$ItemOf<S>> {
  return staying(overOwn<$ItemOf<S>, S>(cursor));
}

export function $handedOn<T>(made: Generator<T>): Generator<unknown> {
  return staying(handingOn<unknown, Generator<T>>(made), made.$site);
}

function* keysOf<T, S>(source: S): Generator<T> {
  for (const item of source.keys()) yield item;
}

function* valuesOf<T, S>(source: S): Generator<T> {
  for (const item of source.values()) yield item;
}

function* entriesOfList(all: Gc<unknown[]>): Generator<unknown> {
  for (let i = 0; i < all.length; i++) yield $vague<Gc<unknown[]>>([i, all[i]]);
}

function* entriesOf<T, S>(source: S): Generator<T> {
  if ($kindOf(source) === $Kind.Set) for (const item of source) yield [item, item];
  else if ($isUntyped() && $kindOf(source) === $Kind.List && "$items" in source) yield* entriesOfList(source.$items);
  else for (const item of source.entries()) yield item;
}

export function $lastingKeys<T, S>(source: S): Generator<T> {
  return staying(keysOf<T, S>(source), siteFor(source));
}

export function $lastingValues<T, S>(source: S): Generator<T> {
  return staying(valuesOf<T, S>(source), siteFor(source));
}

export function $lastingEntries<T, S>(source: S): Generator<T> {
  return staying(entriesOf<T, S>(source), siteFor(source));
}

export function $lastingItems<T, S>(source: S): Generator<T> {
  return staying($generatorOver<T, S>(source), siteFor(source));
}

export function $mustBeResult(step: unknown): unknown {
  if (step === null || ($typeof(step) !== "object" && $typeof(step) !== "function")) throw new TypeError("Iterator result interface is not an object.");
  return step;
}

export function $shutDown(it: unknown): void {
  if (it.return != null) $mustBeResult(it.return());
}

function* byProtocol(it: unknown): Generator<unknown> {
  const isKept = $isUntyped() && (it instanceof $Record || ($mentions("Proxy()") && $trapsOf(it) !== null)), next = $isUntyped() && isKept ? it.next : undefined;
  const ask = (): unknown => $mustBeResult($isUntyped() && isKept ? ($mustBeCalled(next, ""), $call0(next, it)) : it.next());
  let isOpen = true;
  try {
    yield undefined;
    isOpen = false;
    for (let step = ask(); !step.done; step = ask()) {
      const value = step.value;
      isOpen = true;
      yield value;
      isOpen = false;
    }
  } finally {
    if (isOpen) $shutDown(it);
  }
}

/** What `[Symbol.iterator]()` has returned */
export function $cursorIn(it: unknown): Generator<unknown> {
  return $asMade(it, (made): Generator<unknown> => ($fits<Generator<unknown>>(made) ? made : begun(byProtocol(made))));
}

function begun(made: Generator<unknown>): Generator<unknown> {
  made.$next();
  return made;
}

export function $nextOf<S>(cursor: S): IteratorResult<$ItemOf<S>> {
  if (cursor.$next()) return { value: cursor.$cur(), done: false };
  return { value: undefined, done: true };
}

export function $iteratorOfAny(source: unknown, isPlain: boolean): unknown {
  return $asMade(source, (it): unknown => {
    if (!isPlain && $methodAside(it, "@@iterator") !== undefined) return $call0($methodAside(it, "@@iterator"), it);
    if ($kindOf(it) === $Kind.List || $kindOf(it) === $Kind.Typed || $kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set || typeof it === "string") return staying(handingOn(it), siteFor(it));
    if ($hasMember(it, "@@iterator") && $kindOf(it) !== $Kind.Record) return it[Symbol.iterator]();
    return check(!isPlain), iteratorAskedOf(source);
  }, "List Typed Map Set Function @@iterator", (): unknown => (check(!isPlain), iteratorAskedOf(source)));
}

function iteratorAskedOf(source: unknown): unknown {
  const make: unknown = source[Symbol.iterator];
  $mustBeCalled(make, "");
  return $call0(make, source);
}

/** What `yield*` asks */
export function $$delegated<S>(source: S) {
  if (!$isDynamic(source) && $$isSentTo(source)) return source;
  if ($isUntyped() && $isDynamic(source)) return $iteratorOfAny(source, false);
  if ($isDynamic(source) || $kindOf(source) === $Kind.Foreign || $kindOf(source) === $Kind.Instance || $kindOf(source) === $Kind.Object || $kindOf(source) === $Kind.Record) return source[Symbol.iterator]();
  return $lastingItems<$ItemOf<S>, S>(source);
}

/** Likewise, if that is a generator which the program has written for it */
export function $$opened<S>(source: S) {
  if ($isDynamic(source) && $$isSentTo(source)) return $$delegated(source);
  if ($kindOf(source) === $Kind.Instance && $makesGenerator(source)) return source[Symbol.iterator]();
  if ($$mayBeTold(source) && !$isDynamic(source) && ($kindOf(source) === $Kind.Instance || $kindOf(source) === $Kind.Object || $kindOf(source) === $Kind.Record)) return toBeAsked(source[Symbol.iterator]());
  return source;
}

function toBeAsked<I>(it: I): I {
  if (!$$isAsked(it)) $refuse("It is not known how to ask this iterator");
  return it;
}

function cannotThrow(): never {
  throw new TypeError("The iterator, to which yield* delegated iteration, does not have a 'throw' method.");
}

export function $$thrownInto<I>(it: I, reason: unknown) {
  if ($isUntyped() && $isDynamic(it) && ($is<Generator<unknown>>(it) ? (it as Generator<unknown>).$staysOpen || (it as Generator<unknown>).$lacksThrow : it.throw == null)) $$left(it), cannotThrow();
  if (!$isDynamic(it) && $$isSentTo(it) && (it.$staysOpen || it.$lacksThrow)) $$left(it), cannotThrow();
  if ($isDynamic(it) || $kindOf(it) === $Kind.Foreign || "throw" in it) return it.throw(reason);
  $$left(it), cannotThrow();
  return it.next(reason);
}

export function $$canReturn<I>(it: I): boolean {
  if ($isDynamic(it) || $$isSentTo(it)) return true;
  return $kindOf(it) === $Kind.Object && $hasMember(it, "return") ? it.return != null : "return" in it;
}

export function $$stepIn<R>(step: Own<R>): R {
  if ($isUntyped() && ($isDynamic(step) || $kindOf(step) === $Kind.Open)) $asMade(step, it => void ($kindOf(it) === $Kind.Object || $mustBeResult(it)));
  return step;
}

/** An async generator does not wait for it. */
export function $$settled(value: unknown): unknown {
  return value;
}

export function $$returnedInto<I>(it: I, value: unknown) {
  if (!$isDynamic(it) && $$isSentTo(it)) return it.$returnedInto(value);
  if ($isDynamic(it)) return returnedInto(it, value);
  if ($kindOf(it) === $Kind.Object && $hasMember(it, "return")) return it.return == null ? it.next() : it.return($vague(value));
  return "return" in it ? it.return($vague(value)) : it.next();
}

function returnedInto(it: unknown, value: unknown): unknown {
  if ($is<Generator<unknown>>(it)) return (it as Generator<unknown>).$returnedInto(value);
  return it.return == null ? { value, done: true } : $mustBeResult(it.return(value));
}

export function $$left<I>(it: I): void {
  if ($isUntyped() && $isDynamic(it)) return $is<Generator<unknown>>(it) ? (it as Generator<unknown>).$leave() : $shutDown(it);
  if ($kindOf(it) === $Kind.Open && !$isDynamic(it)) $asMade(it, made => $$left(made));
  else if ($kindOf(it) === $Kind.Object && $hasMember(it, "return")) void (it.return != null && it.return());
  else if ("$leave" in it) it.$leave();
  else if ("return" in it) it.return();
}

function mustBeCount<T>(from: Generator<T>, n: number, name: string): number {
  const isCount = n > -1 && (n <= Number.MAX_SAFE_INTEGER || n === Infinity);
  if (!isCount) from.$leave();
  if (!isCount) throw new RangeError("Iterator.prototype." + name + " argument must " + (n !== n ? "not be NaN." : "be non-negative safe integer or +Infinity"));
  return Math.trunc(n);
}

/** A generator that begins with this question is asked to return even if it has not run yet. */
declare function $isLeftAtOnce(): boolean;

function* taken<T>(from: Generator<T>, count: number): Generator<T> {
  if ($isLeftAtOnce()) {
    from.$leave();
    return;
  }
  let left = count;
  if (left === 0) {
    from.$leave();
    return;
  }
  for (const x of from) {
    yield x;
    if (--left === 0) return;
  }
}

function* dropped<T>(from: Generator<T>, count: number): Generator<T> {
  if ($isLeftAtOnce()) {
    from.$leave();
    return;
  }
  let left = count;
  for (const x of from) if (left-- <= 0) yield x;
}

export function $mayBeHelper(): boolean {
  return $mentions("map") || $mentions("filter") || $mentions("flatMap") || $mentions("take") || $mentions("drop") || $mentions("Iterator");
}

export abstract class Generator$more<T> {
  [Symbol.iterator](): Generator<T> {
    return this;
  }

  $leave(): void {
    if (!this.$staysOpen) this.return();
  }

  $begin(): void {
    this.hasBegun = true;
  }

  $stayOpen(): void {
    this.$staysOpen = true;
  }

  next$0(): IteratorResult<T> {
    if (this.$next()) return { value: this.$cur(), done: false };
    return { value: undefined, done: true };
  }

  return(): IteratorResult<T> {
    check(!this.$staysOpen);
    if ($hasMember(this, "$asked")) return this.return$1(undefined);
    if (!this.hasBegun) this.$finish();
    if (this.step !== null) this.$close();
    check(this.$isOver());
    return { value: undefined, done: true };
  }

  $isOver(): boolean {
    return this.step === null;
  }

  *map<U>(make: (x: T, i: int) => U): Generator<U> {
    if ($isLeftAtOnce()) {
      this.$leave();
      return;
    }
    let i = 0;
    for (const x of this) yield make(x, i++);
  }

  *filter(keep: (x: T, i: int) => unknown): Generator<T> {
    if ($isLeftAtOnce()) {
      this.$leave();
      return;
    }
    let i = 0;
    for (const x of this) if (keep(x, i++)) yield x;
  }

  *flatMap<R>(make: (x: T, i: int) => R): Generator<$ItemOf<R>> {
    if ($isLeftAtOnce()) {
      this.$leave();
      return;
    }
    let i = 0;
    for (const x of this) {
      const inner = make(x, i++);
      if (inner === null || (typeof inner !== "object" && typeof inner !== "function")) throw new TypeError("GetIteratorFlattenable expects its first argument to be an object");
      for (const y of inner) yield y;
    }
  }

  take(count: number): Generator<T> {
    return taken(this, mustBeCount(this, count, "take"));
  }

  drop(count: number): Generator<T> {
    return dropped(this, mustBeCount(this, count, "drop"));
  }

  toArray(): T[] {
    return $collect(this);
  }

  forEach(visit: (x: T, i: int) => void): void {
    let i = 0;
    for (const x of this) visit(x, i++);
  }

  some(test: (x: T, i: int) => unknown): boolean {
    let i = 0;
    for (const x of this) if (test(x, i++)) return true;
    return false;
  }

  every(test: (x: T, i: int) => unknown): boolean {
    let i = 0;
    for (const x of this) if (!test(x, i++)) return false;
    return true;
  }

  find(test: (x: T, i: int) => unknown): T | undefined {
    let i = 0;
    for (const x of this) if (test(x, i++)) return x;
    return undefined;
  }

  reduce<U>(step: (sum: U, x: T, i: int) => U, first: Own<U>): U {
    let sum = first, i = 0;
    for (const x of this) sum = step(sum, x, i++);
    return sum;
  }

  reduce$1(step: (sum: T, x: T, i: int) => T): T {
    if (!this.$next()) throw new TypeError("Iterator.prototype.reduce requires an initial value or an iterator that is not done.");
    let sum: T = this.$cur(), i = 1;
    for (const x of this) sum = step(sum, x, i++);
    return sum;
  }

  [Symbol.dispose](): void {
    this.$leave();
  }

  $show(p): void {
    if (!$mentions("%iterators")) return check(false);
    check(this.$site !== 0);
    if (this.$site > 0 || this.$site === -4) p.add("{}");
    else if (this.$site === -2 || this.$site === -3) p.rest(this, this.$site === -2 ? "MapIterator" : "SetIterator");
    else p.value(Object.create(Object.getPrototypeOf(this)));
  }

  toString(): string {
    if ($mentions("%iterators")) return $$tagOf(this);
    check(!this.$staysOpen && !$mayBeHelper());
    return "[object Generator]";
  }
}

function* concat(sources: Gc<unknown[]>): Generator<unknown> {
  for (const source of sources) for (const item of source) yield item;
}

export abstract class Iterator {
  static from<S>(source: S): Generator<$ItemOf<S>> {
    if ($isUntyped() && ($isDynamic(source) || $kindOf(source) === $Kind.Record)) return $canBeCalled(source, "next") ? $cursorIn(source) : $overMade(source, 1);
    return $generatorOver<$ItemOf<S>, S>(source);
  }

  static concat(...sources: unknown[]): Generator<unknown> {
    return concat(sources.slice());
  }
}

export abstract class String$iterators {
  [Symbol.iterator](): Generator<string> {
    return $lastingItems<string, string>(this);
  }
}

export abstract class Map$iterators<K, V> {
  [Symbol.iterator]() {
    return this.entries();
  }
}

export abstract class Set$iterators<K> {
  [Symbol.iterator]() {
    return this.values();
  }
}

/** The method is looked up where the resource is declared. */
export function $$disposer<T>(x: T, isAsync: boolean) {
  if ($kindOf(x) === $Kind.Foreign) return $disposerOfJs($anyOf(x), isAsync);
  if ($isDynamic(x)) check(x == null || $hasSymbol(x, "@@dispose") || (isAsync && $hasSymbol(x, "@@asyncDispose")));
  return undefined;
}

export function $$dispose<T, D>(x: T, disposer: D): void {
  if ($kindOf(x) === $Kind.Foreign) return void disposer();
  $asMade(x, it => {
    if ($kindOf(it) === $Kind.Function && $isUntyped()) $vague(x)[Symbol.dispose]();
    else if (it != null) it[Symbol.dispose]();
  });
}

export function $$disposed<T, D>(x: T, disposer: D) {
  if ($kindOf(x) === $Kind.Foreign) return disposer();
  return $asMade(x, it => {
    if (it == null) return;
    if ($kindOf(it) === $Kind.Foreign) return $disposerOfJs($anyOf(it), true)();
    if ($kindOf(it) === $Kind.Function && $isUntyped()) return $hasSymbol(it, "@@asyncDispose") ? $vague(x)[Symbol.asyncDispose]() : $$dispose(x, disposer);
    if ("@@asyncDispose" in it) return it[Symbol.asyncDispose]();
    it[Symbol.dispose]();
  });
}

export function $throwUnlessObject(x: unknown, text: string): void {
  "use inline";
  if (x == null) isNoObject(x, text);
}

function isNoObject(x: unknown, text: string): never {
  "use noinline";
  throw new TypeError((x === null ? "null" : "undefined") + " is not an object (evaluating '" + text + "')");
}

export function $$suppressed(error: unknown, suppressed: unknown): SuppressedError {
  return new SuppressedError(error, suppressed);
}
