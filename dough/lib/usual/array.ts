import { $vecAppendCopies, $vecDrain, $vecInsert, $vecInsertAll } from "../primitives.ts";

const NO_MORE: unknown[] = [];

function pour<T, I>(into: T[], item: I, skipsHoles: boolean): void {
  $asMade(item, it => {
    if ($kindOf(it) === $Kind.List && skipsHoles) $mustTellHoles(it);
    if ($hasMember(it, "$traps") && !skipsHoles) pourAll(into, $concatOf(it, NO_MORE), false);
    else if ($hasMember(it, "$traps") && $isListThrough(it)) pourThrough(into, it, 0);
    else if ($kindOf(it) === $Kind.Foreign ? !$isList(it) : $kindOf(it) !== $Kind.List) into.push(it);
    else if ($isUntyped() && $isPartOf<unknown, T>()) pourAll(into, it, skipsHoles);
    else if ($tellsHoles(it) && skipsHoles) for (let i = 0; i < it.length; i++) $isHole(it, i) || into.push(it[i]);
    else if ($tellsHoles(it)) $pourAsItIs(into, it);
    else for (const each of it) into.push(each);
  }, $isPartOf<unknown, T>() ? "List" : "all", () => void into.push(item));
}

function $appendAsItIs<T extends Copy>(into: T[], more: T[]): void {
  $vecAppendCopies(into, more, 0, more.length);
}

export function $pourAsItIs<T>(into: T[], more): void {
  if ($sameType(more, into) && $isCopy<T>()) return $appendAsItIs(into, more);
  for (let i = 0; i < more.length; i++) !$isHole(more, i) ? void into.push(more[i]) : $isPartOf<undefined, T>() ? $lengthen(into, into.length + 1) : check(false);
}

function pourAll<L>(into: unknown[], list: L, skipsHoles: boolean): void {
  let at = 0;
  for (const each of list) !$isHole(list, at++) ? into.push(each) : skipsHoles ? 0 : into.push($theHole());
}

function pourThrough<T>(into: T[], proxy: unknown, depth: number, level: int = 0): void {
  for (let i = 0, count = $wholeFor(proxy.length); i < count; i++) if (i in proxy) pourDeep(into, [proxy[i]], depth, level);
}

function pourDeep<T, L>(into: T[], list: L, depth: number, level: int): void {
  $nested(level, 39840);
  let at = 0;
  for (const item of list) {
    if ($isHole(list, at++)) continue;
    $asMade(item, it => {
      if ($kindOf(it) === $Kind.List && depth >= 1) $mustTellHoles(it);
      if ($hasMember(it, "$traps") && depth >= 1 && $isListThrough(it)) pourThrough(into, it, depth - 1, level + 1);
      else if (($kindOf(it) === $Kind.Foreign ? $isList(it) : $kindOf(it) === $Kind.List) && depth >= 1) pourDeep(into, it, depth - 1, level + 1);
      else if ($fits<T>(it)) into.push(it);
      else check(false);
    }, $isPartOf<unknown, T>() ? "List" : "all", () => void into.push(item));
  }
}

function nothingToBeginWith(name: string): never {
  throw new TypeError(name + " of empty array with no initial value");
}

export class $Places<T> implements Value {
  private at: int = -1;
  constructor(private readonly a: View<T[]>) {}

  $next(): boolean {
    if (++this.at < this.a.length) return true;
    this.at = 4294967296;
    return false;
  }

  $cur(): int {
    return this.at;
  }
}

export class $Items<T> implements Value {
  private at: int = -1;
  constructor(private readonly a: View<T[]>) {}

  $next(): boolean {
    if (++this.at < this.a.length) return true;
    this.at = 4294967296;
    return false;
  }

  $cur(): View<T> {
    return this.a[this.at];
  }
}

/** How many `Array(count)` has */
export function $$holes<T>(count: T): u32 {
  "use inline";
  check(typeof count === "number");
  if (count >>> 0 !== count) throw new RangeError("Array length must be a positive integer of safe magnitude.");
  return count >>> 0;
}

/** `[].concat(...all)` */
export function $$joined<T>(all: T[]): $Flat<T>[] {
  const made: $Flat<T>[] = [];
  check(!$mentions("isConcatSpreadable"));
  for (const item of all) pour(made, item, false);
  return made;
}

export function $$mustFill(length: int, count: u32): void {
  "use inline";
  check(length >= count);
}

export function $$holesJoined<S>(count: u32, separator: S): string {
  const text = separator === undefined ? "," : $textOf(separator);
  return count > 1 ? text.repeat(count - 1) : "";
}

export function $holes<T>(count: number): T[] {
  $$holes(count);
  if (!$tellsHoles(new Array<T>()) && !($isUntyped() && $isPartOf<unknown, T>())) return $madeTimes<T>(count >>> 0, () => undefined);
  const all: T[] = [];
  makeRoom(all, count >>> 0);
  if (count > 0) $lengthen(all, count >>> 0);
  return all;
}

export function $$wasFilled<T>(list: T[], count: number, first: number): void {
  "use inline";
  check(count >= list.length || first >= list.length);
}

declare function $is<T>(x: unknown): boolean;

export function $fitsInto<L>(list: L, v: unknown): boolean {
  "use inline";
  if (typeof v !== "number") return false;
  return $isPartOf<$ItemOf<L>, int>() ? $is<$ItemOf<L>>(v + 0) : !$isPartOf<$ItemOf<L>, f32>() || v !== v || Math.fround(v) === v;
}

export function $fittedInto<L>(list: L, v: unknown): $ItemOf<L> {
  "use inline";
  if ($isPartOf<$ItemOf<L>, f32>()) return Math.fround(v as number);
  return ((v as number) + 0) as $ItemOf<L>;
}

export function $newList(...items: unknown[]): unknown[] {
  const count = items[0];
  if (items.length > 1 || typeof count !== "number") return items.slice();
  const all: unknown[] = [];
  if (count >>> 0 !== count) throw new RangeError("Array length must be a positive integer of safe magnitude.");
  $lengthen(all, count >>> 0);
  return all;
}

export function $isAnyList(x: unknown): boolean {
  const is = Array.isArray(x);
  return is;
}

export abstract class Array$more<T> {
  static of<U>(...items: U[]): U[] {
    return items.slice();
  }

  static isArray<U>(x: U): boolean {
    return $asMade(x, (it): boolean => ($kindOf(it) === $Kind.Foreign ? $isList(it) : $hasMember(it, "$traps") ? $isListThrough(it) : $kindOf(it) === $Kind.List), "List", (): boolean => false);
  }

  $set(i: int, v: Own<T>): void {
    "use inline";
    if ($isPartOf<undefined, T>() && i > this.length) $lengthen(this, i);
    if (i === this.length) this.push(v);
    else this[i] = v;
  }

  $add(i: int, v: Own<T>): void {
    "use cold";
    this.$set(i, v);
  }

  $at(i: number): View<T> | undefined {
    $mustNotBeSunk($kindOfItems(this), i);
    return i >>> 0 === i && i < this.length ? this[i >>> 0] : undefined;
  }

  $atKey<K>(key: K): unknown {
    "use inline";
    if ($isDynamic(key)) return isInt32(key) && key >= 0 && key < this.length ? this[key] : $itemOfAny(this, key);
    if (typeof key === "number" && key >>> 0 === key && key < this.length) return this[key >>> 0];
    return $itemOfAny(this, key);
  }

  $setKey<K>(key: K, v: Own<T>): void {
    "use inline";
    if ($isDynamic(key) && isInt32(key) && key >= 0 && key < this.length) this[key] = v;
    else if (typeof key === "number" && key >>> 0 === key && key < this.length) this[key >>> 0] = v;
    else $putAt(this, key, v);
  }

  keys(): $Places<T> {
    return new $Places<T>(this);
  }

  values(): $Items<T> {
    return new $Items<T>(this);
  }

  [Symbol.iterator](): $Items<T> {
    return new $Items<T>(this);
  }

  $filledFrom(from: int): T[] {
    const all = this.slice(from);
    $fillHoles(all, 0);
    return all;
  }

  toSorted(order?: (a: T, b: T) => number): T[] {
    const all = this.slice();
    $fillHoles(all, 0);
    all.sort(order);
    return all;
  }

  toSpliced(from: int, count: Definite<int> = this.length, ...items: T[]): T[] {
    const all = this.slice();
    all.splice(from, count, ...items);
    $fillHoles(all, 0);
    return all;
  }

  with(i: int, v: T): T[] {
    const k = i < 0 ? this.length + i : i;
    if (k < 0 || k >= this.length) throw new RangeError("Array index out of range");
    const all = this.slice();
    all[k] = v;
    $fillHoles(all, 0);
    return all;
  }

  splice(from: int, count: Definite<int> = this.length, ...items: T[]): T[] {
    const at = $relative(from, this.length), removed = $vecDrain(this, at, Math.min(Math.max(count, 0), this.length - at));
    if (items.length > 0) $vecInsertAll(this, at, items.slice());
    return removed;
  }

  splice$0(): T[] {
    return [];
  }

  splice$1(from: int): T[] {
    return this.splice$2(from, this.length);
  }

  splice$2(from: int, count: Definite<int>): T[] {
    const at = $relative(from, this.length);
    return $vecDrain(this, at, Math.min(Math.max(count, 0), this.length - at));
  }

  unshift(...items: T[]): int {
    $vecInsertAll(this, 0, items.slice());
    return this.length;
  }

  unshift$1(item: Own<T>): int {
    $vecInsert<T>(this, 0, item);
    return this.length;
  }

  concat<A>(...items: A): T[] {
    const all = this.slice();
    for (const item of items) pour(all, item, false);
    return all;
  }

  $concatAny<A>(...items: A): unknown[] {
    const all: unknown[] = [];
    pour(all, this, false);
    for (const item of items) pour(all, item, false);
    return all;
  }

  flat$0(): $Flat<T>[] {
    $mustTellHoles(this);
    const all: $Flat<T>[] = [];
    if ($isUntyped() || $tellsHoles(this)) for (let i = 0; i < this.length; i++) $isHole(this, i) || pour(all, this[i], true);
    else for (const item of this) pour(all, item, true);
    return all;
  }

  flat<D extends Exact>(depth: D): $Deep<T, D>[] {
    $mustTellHoles(this);
    const all: $Deep<T, D>[] = [];
    pourDeep(all, this, depth, 0);
    return all;
  }

  flatMap<R>(make: (x: T, i: int, all: T[]) => R): $Flat<R>[] {
    $mustTellHoles(this);
    const all: $Flat<R>[] = [];
    const n = this.length;
    for (let i = 0; i < n && i < this.length; i++) if (!$isHole(this, i)) pour(all, make(this[i], i, this), true);
    return all;
  }

  join(separator: string = ","): string {
    if ($sameType(this, [""])) return $joinTexts(this, separator);
    return $joinedBy(this, separator);
  }

  toString(): string {
    return this.join();
  }

  indexOf<V>(v: V, from: int = 0): int {
    if (v === undefined) $mustTellHoles(this);
    for (let i = $relative(from, this.length); i < this.length; i++) if (this[i] === v && !$isHole(this, i)) return i;
    return -1;
  }

  lastIndexOf<V>(v: V, from: Definite<int> = this.length): int {
    if (v === undefined) $mustTellHoles(this);
    for (let i = from < 0 ? this.length + from : Math.min(from, this.length - 1); i >= 0; i--) if (this[i] === v && !$isHole(this, i)) return i;
    return -1;
  }

  includes<V>(v: V, from: int = 0): boolean {
    if (v === undefined) return this.slice(from).findIndex(x => x === undefined) >= 0;
    if (typeof v !== "number" || v === v) return this.indexOf(v, from) >= 0;
    for (let i = $relative(from, this.length); i < this.length; i++) if (this[i] !== this[i]) return true;
    return false;
  }

  forEach(visit: (x: T, i: int, all: T[]) => void): void {
    $mustTellHoles(this);
    const n = this.length;
    for (let i = 0; i < n && i < this.length; i++) if (!$isHole(this, i)) visit(this[i], i, this);
  }

  map<U>(make: (x: T, i: int, all: T[]) => U): U[] {
    $mustTellHoles(this);
    const result: U[] = [];
    const n = this.length;
    makeRoom(result, n);
    for (let i = 0; i < n; i++) {
      if ($isUntyped() && $isPartOf<unknown, T>() && (i >= this.length || $isHole(this, i))) $isPartOf<unknown, U>() ? $lengthen(result, i + 1) : check(false);
      else if ($tellsHoles(this) && i < this.length && $isHole(this, i)) $isPartOf<undefined, U>() ? $lengthen(result, i + 1) : check(false);
      else result.push(make(this[i], i, this));
    }
    return result;
  }

  $mapAroundHoles<U>(make: (x: T, i: int, all: T[]) => U): (U | undefined)[] {
    const result: (U | undefined)[] = [];
    const n = this.length;
    makeRoom(result, n);
    for (let i = 0; i < n; i++) i >= this.length || $isHole(this, i) ? $lengthen(result, i + 1) : void result.push(make(this[i], i, this));
    return result;
  }

  $sifted<S = T>(keep: (x: T, i: int, all: T[]) => unknown): S[] {
    const result: S[] = [];
    const n = this.length;
    for (let i = 0; i < n && i < this.length; i++) {
      const x = this[i];
      if (keep(x, i, this)) result.push(x);
    }
    return result;
  }

  filter<S = T>(keep: (x: T, i: int, all: T[]) => unknown): S[] {
    $mustTellHoles(this);
    const result: S[] = [];
    const n = this.length;
    for (let i = 0; i < n && i < this.length; i++) {
      if ($isHole(this, i)) continue;
      const x = this[i];
      if (keep(x, i, this)) result.push(x);
    }
    return result;
  }

  find(test: (x: T, i: int, all: T[]) => unknown): View<T> | undefined {
    const n = this.length;
    for (let i = 0; i < n; i++) {
      const x = $isUntyped() && $isPartOf<unknown, T>() && i >= this.length ? undefined : this[i];
      if (test(x, i, this)) return x;
    }
    return undefined;
  }

  findIndex(test: (x: T, i: int, all: T[]) => unknown): int {
    const n = this.length;
    for (let i = 0; i < n; i++) if (test($isUntyped() && $isPartOf<unknown, T>() && i >= this.length ? undefined : this[i], i, this)) return i;
    return -1;
  }

  some(test: (x: T, i: int, all: T[]) => unknown): boolean {
    $mustTellHoles(this);
    const n = this.length;
    for (let i = 0; i < n && i < this.length; i++) if (!$isHole(this, i) && test(this[i], i, this)) return true;
    return false;
  }

  every(test: (x: T, i: int, all: T[]) => unknown): boolean {
    $mustTellHoles(this);
    const n = this.length;
    for (let i = 0; i < n && i < this.length; i++) if (!$isHole(this, i) && !test(this[i], i, this)) return false;
    return true;
  }

  reduce<U>(step: (sum: U, x: T, i: int, all: T[]) => U, first: Own<U>): U {
    $mustTellHoles(this);
    let sum = first;
    const n = this.length;
    for (let i = 0; i < n && i < this.length; i++) if (!$isHole(this, i)) sum = step(sum, this[i], i, this);
    return sum;
  }

  reduce$1(step: (sum: T, x: T, i: int, all: T[]) => T): T {
    $mustTellHoles(this);
    const n = this.length;
    let first = 0;
    while (first < n && $isHole(this, first)) first++;
    if (first === n) nothingToBeginWith("reduce");
    let sum: T = this[first];
    for (let i = first + 1; i < n && i < this.length; i++) if (!$isHole(this, i)) sum = step(sum, this[i], i, this);
    return sum;
  }

  /** Of a list that has come out of `any` */
  $reduced(step: (sum: unknown, x: T, i: int, all: T[]) => unknown, way: int): unknown {
    $mustTellHoles(this);
    const n = this.length;
    let i = way > 0 ? 0 : n - 1;
    while (i >= 0 && i < n && $isHole(this, i)) i += way;
    if (i < 0 || i >= n) nothingToBeginWith(way > 0 ? "reduce" : "reduceRight");
    let sum: unknown = this[i];
    for (i += way; i >= 0 && i < n; i += way) if (i < this.length && !$isHole(this, i)) sum = step(sum, this[i], i, this);
    return sum;
  }

  reduceRight<U>(step: (sum: U, x: T, i: int, all: T[]) => U, first: Own<U>): U {
    $mustTellHoles(this);
    let sum = first;
    for (let i = this.length - 1; i >= 0; i--) if (i < this.length && !$isHole(this, i)) sum = step(sum, this[i], i, this);
    return sum;
  }

  reduceRight$1(step: (sum: T, x: T, i: int, all: T[]) => T): T {
    $mustTellHoles(this);
    let last = this.length - 1;
    while (last >= 0 && $isHole(this, last)) last--;
    if (last < 0) nothingToBeginWith("reduceRight");
    let sum: T = this[last];
    for (let i = last - 1; i >= 0; i--) if (i < this.length && !$isHole(this, i)) sum = step(sum, this[i], i, this);
    return sum;
  }
}

export class $Count implements Value {
  private at: int = -1;
  constructor(private readonly end: int) {}

  $next(): boolean {
    if (this.at < this.end) this.at++;
    return this.at < this.end;
  }

  $cur(): int {
    return this.at;
  }
}

export class $TypedItems<T, A> implements Value {
  private readonly places: $Count;
  constructor(private readonly a: View<A>) {
    this.places = new $Count(a.length);
  }

  $next(): boolean {
    return this.places.$next();
  }

  $cur(): T {
    return this.a[this.places.$cur()];
  }
}

export class $TypedEntries<T, A> implements Value {
  private readonly places: $Count;
  constructor(private readonly a: View<A>) {
    this.places = new $Count(a.length);
  }

  $next(): boolean {
    return this.places.$next();
  }

  $cur(): [int, T] {
    return [this.places.$cur(), this.a[this.places.$cur()]];
  }
}

export abstract class TypedArray$more<T, A> {
  keys(): $Count {
    return new $Count(this.length);
  }

  values(): $TypedItems<T, A> {
    return new $TypedItems<T, A>(this);
  }

  [Symbol.iterator](): $TypedItems<T, A> {
    return new $TypedItems<T, A>(this);
  }

  entries(): $TypedEntries<T, A> {
    return new $TypedEntries<T, A>(this);
  }

  filter(keep: (x: T, i: int, all: A) => unknown): A {
    const all = this.slice();
    let count = 0;
    for (let i = 0; i < this.length; i++) {
      const x = this[i];
      if (keep(x, i, this)) all[count++] = x;
    }
    return all.slice(0, count);
  }

  findLast(test: (x: T, i: int, all: A) => unknown): T | undefined {
    for (let i = this.length - 1; i >= 0; i--) {
      const x = this[i];
      if (test(x, i, this)) return x;
    }
    return undefined;
  }

  reduce$1(step: (sum: number, x: T, i: int, all: A) => number): number {
    if (this.length === 0) nothingToBeginWith("TypedArray.prototype.reduce");
    let sum: number = this[0];
    for (let i = 1; i < this.length; i++) sum = step(sum, this[i], i, this);
    return sum;
  }

  reduceRight<U>(step: (sum: U, x: T, i: int, all: A) => U, first: Own<U>): U {
    let sum = first;
    for (let i = this.length - 1; i >= 0; i--) sum = step(sum, this[i], i, this);
    return sum;
  }

  reduceRight$1(step: (sum: number, x: T, i: int, all: A) => number): number {
    if (this.length === 0) nothingToBeginWith("TypedArray.prototype.reduceRight");
    let sum: number = this[this.length - 1];
    for (let i = this.length - 2; i >= 0; i--) sum = step(sum, this[i], i, this);
    return sum;
  }

  with(i: int, v): A {
    const k = i < 0 ? this.length + i : i;
    check(i > -(2 ** 52) && i < 2 ** 52);
    if (k < 0 || k >= this.length) throw new RangeError("index is out of range");
    const all = this.slice();
    all[k] = v;
    return all;
  }

  toSorted(order?: (a: T, b: T) => number): A {
    const all = this.slice();
    all.sort(order);
    return all;
  }

  toReversed(): A {
    const all = this.slice();
    all.reverse();
    return all;
  }

  at(i: int): T | undefined {
    const k = i < 0 ? this.length + i : i;
    return k >= 0 && k < this.length ? this[k] : undefined;
  }

  forEach(visit: (x: T, i: int, all: A) => void): void {
    for (let i = 0; i < this.length; i++) visit(this[i], i, this);
  }

  map<U>(make: (x: T, i: int, all: A) => U): A {
    const made = this.slice();
    for (let i = 0; i < made.length; i++) made[i] = make(this[i], i, this);
    return made;
  }

  reduce<U>(step: (sum: U, x: T, i: int, all: A) => U, first: Own<U>): U {
    let sum = first;
    for (let i = 0; i < this.length; i++) sum = step(sum, this[i], i, this);
    return sum;
  }

  find(test: (x: T, i: int, all: A) => unknown): T | undefined {
    for (let i = 0; i < this.length; i++) {
      const x = this[i];
      if (test(x, i, this)) return x;
    }
    return undefined;
  }

  reverse(): this {
    for (let i = 0, j = this.length - 1; i < j; i++, j--) {
      const x = this[i];
      this[i] = this[j];
      this[j] = x;
    }
    return this;
  }

  sort(order?: (a: T, b: T) => number): this {
    const all = $collect(this);
    if (order !== undefined) sortStepByStep(all, order);
    else all.sort((a, b) => (a < b ? -1 : a > b ? 1 : a === b ? (a !== 0 ? 0 : 1 / a < 1 / b ? -1 : 1 / a > 1 / b ? 1 : 0) : a !== a ? (b !== b ? 0 : 1) : -1));
    for (let i = 0; i < all.length; i++) this[i] = all[i];
    return this;
  }

  toString(): string {
    return this.join();
  }
}

export function $byteLength<A>(a: A): int {
  return a.length * $sizeOfItems(a);
}

declare function $sizeOfItems(a): int;

export function $narrowedList<From, To>(list: From[]): To[] {
  return list.map((item): To => item as To);
}

export function $spreadTested<T>(all: T[], from): void {
  for (const item of from) all.push(item as T);
}

/** What `Array.prototype.method.call` is given */
export function $$mustBeList<T extends Copy>(x: T): T {
  if ($isDynamic(x) && !$isGuest()) $leaveUntyped("This is likely to be no array");
  $asMade(x, it => {
    if ($kindOf(it) !== $Kind.List && $kindOf(it) !== $Kind.Foreign) $refuse("The methods of arrays only apply to arrays");
  });
  return x;
}
