import { Mirror } from "../mirror.ts";

const NO_INDEX = 4294967295;

function indexIn(key: string): u32 {
  "use inline";
  return key.length > 0 && (key.charCodeAt(0) ^ 48) < 10 ? digitsIn(key) : NO_INDEX;
}

function digitsIn(key: string): u32 {
  if (key.length > 10 || (key.length > 1 && key.charCodeAt(0) === 48)) return NO_INDEX;
  let n = 0;
  for (let i = 0; i < key.length; i++) {
    const digit = key.charCodeAt(i) ^ 48;
    if (digit > 9) return NO_INDEX;
    n = n * 10 + digit;
  }
  return n < NO_INDEX ? n : NO_INDEX;
}

function nameOf<K>(key: K): string {
  "use inline";
  if (!$isDynamic(key) && typeof key === "symbol" && !$isGuest()) $leaveUntyped("This symbol is a key");
  check(typeof key !== "symbol");
  return $textOf(key);
}

export { nameOf as $keyText };

/** What a record has of its own for a method that JavaScript looks for */
export function $methodIn(it, name): unknown {
  const f = it.$own(name);
  if ($isDynamic(f)) return typeof f === "function" ? f : undefined;
  check(typeof f !== "function");
  return undefined;
}

function indexOf<K>(key: K): u32 {
  "use inline";
  if (typeof key === "number") return key >>> 0 === key ? key >>> 0 : NO_INDEX;
  return indexIn(nameOf(key));
}

class Keys<V> implements Value {
  private at: int = -1;
  constructor(
    private readonly of: View<$Record<V>>,
    private readonly all: string[],
  ) {}

  $next(): boolean {
    while (++this.at < this.all.length) if (this.of.$hasOwn(this.all[this.at])) return true;
    return false;
  }

  $cur(): string {
    return this.all[this.at];
  }
}

/** An object whose keys are not known ahead */
export class $Record<V> implements Value {
  private named = new Map<string, V>();
  private numbered: Box<Map<u32, V>> | null = null;
  /** By the names that the compiler gives to symbols */
  private symbols: Box<Map<string, V>> | null = null;
  /** It has no prototype. */
  $isBare = false;
  /** Its prototype is empty, and has none. */
  $isHeir = false;
  $isFrozen = false;
  private holdsTexts = false;

  /** JavaScript makes a string of what is assigned from now on. */
  $holdTexts(): void {
    this.holdsTexts = true;
  }

  private mustFit<K>(key: K, value: V): void {
    "use inline";
    if (!$mentions("env") || !$isPartOf<undefined, V>() || !this.holdsTexts) return;
    check(typeof value === "string");
    if (typeof value === "string") $variableChanges(key, value);
  }

  $freeze(): void {
    this.$isFrozen = true;
    this.named.$stiffens();
  }

  $mirror(named: Mirror<string, V>, numbered: Mirror<u32, V>): void {
    this.named.$mirror(named);
    (this.numbered ??= new Map<u32, V>()).$mirror(numbered);
  }

  $own(name: string): View<V> | undefined {
    const i = indexIn(name);
    return i === NO_INDEX ? this.named.get(name) : this.numbered?.get(i);
  }

  /** The units for its keys, all of which are among `names` */
  $order(names: string, codes: string): string {
    const all = names.split("\0");
    return this.$keys().map(key => codes[all.indexOf(key)]).join("");
  }

  $makeBare(): void {
    this.$isBare = true;
  }

  private missing(key: string): undefined {
    if (!this.$isBare) $mustNotBeInherited(key);
    return undefined;
  }

  $get<K>(key: K): View<V> | undefined {
    const i = indexOf(key);
    if (i !== NO_INDEX) return this.numbered?.get(i);
    const name = nameOf(key), found = this.named.get(name);
    return found !== undefined ? found : this.named.has(name) ? undefined : this.missing(name);
  }

  $set<K>(key: K, value: Own<V>): void {
    if (this.$isFrozen) {
      if (!this.$hasOwn(key)) $isRefused("Attempting to define property on object that is not extensible.");
      $isReadonly();
    }
    this.mustFit(key, value);
    const i = indexOf(key);
    if (i !== NO_INDEX) return void (this.numbered ??= new Map<u32, V>()).set(i, value);
    const name = nameOf(key);
    check(name !== "__proto__" || this.$isBare);
    this.named.set(name, value);
  }

  /** `at`: where the literals have it */
  $getUsual(name: string, at: int): View<V> | undefined {
    "use inline";
    return this.named.$hasAt(at, name) ? this.named.$valueAt(at) : this.$get(name);
  }

  $setUsual(name: string, value: Own<V>, at: int): void {
    "use inline";
    this.mustFit(name, value);
    if (!this.$isFrozen && this.named.$hasAt(at, name)) this.named.$putAt(at, value);
    else this.$set(name, value);
  }

  $bySymbol(name: string): View<V> | undefined {
    return this.symbols?.get(name);
  }

  $setSymbol(name: string, value: Own<V>): void {
    if (this.$isFrozen) $isReadonly();
    (this.symbols ??= new Map<string, V>()).set(name, value);
  }

  $hasSymbol(name: string): boolean {
    return this.symbols?.has(name) === true;
  }

  $namesOfSymbols(): string[] {
    return this.symbols === null ? [] : [...this.symbols.keys()];
  }

  $eachSymbol(visit: (key: string, value: V) => void): void {
    if ($isUntyped() && this.symbols !== null) for (const [key, value] of this.symbols) visit(key, value);
  }

  /** Whatever the name is */
  $define(name: string, value: Own<V>): void {
    if (name === "__proto__") this.named.set(name, value);
    else this.$set(name, value);
  }

  $hasOwn<K>(key: K): boolean {
    const i = indexOf(key);
    return i === NO_INDEX ? this.named.has(nameOf(key)) : this.numbered?.has(i) === true;
  }

  $has<K>(key: K): boolean {
    return this.$hasOwn(key) || (!this.$isBare && $isInherited(nameOf(key)));
  }

  $delete<K>(key: K): boolean {
    if (this.$isFrozen && this.$hasOwn(key)) $isRefused("Unable to delete property.");
    if ($mentions("env") && $isPartOf<undefined, V>() && this.holdsTexts) $variableChanges(key, null);
    const i = indexOf(key);
    if (i === NO_INDEX) this.named.delete(nameOf(key));
    else this.numbered?.delete(i);
    return true;
  }

  private numbers(): u32[] {
    const all = this.numbered === null ? [] : [...this.numbered.keys()];
    all.sort((a, b) => a - b);
    return all;
  }

  $each(visit: (key: string, value: V) => void): void {
    for (const i of this.numbers()) visit($str(i), this.numbered!.get(i) as V);
    for (const [key, value] of this.named) visit($asKeyIs(key), value);
  }

  $keys(): string[] {
    const all = this.numbers().map(i => $str(i));
    for (const key of this.named.keys()) all.push($asKeyIs(key));
    return all;
  }

  $keysLeft(): Keys<V> {
    return new Keys<V>(this, this.$keys());
  }

  $assign<T>(from: T): void {
    $eachProperty(from, (key, value) => this.$set(key, value));
    if ($isUntyped()) $asMade(from, it => void ($kindOf(it) === $Kind.Record && ($hasMember(it, "$shape") ? it.$eachSymbol(() => check(false)) : it.$namesOfSymbols().forEach(key => this.$setSymbol(key, it.$bySymbol(key))))));
  }

  $mapped(change: (value: V) => V): $Record<V> {
    const made = new $Record<V>();
    this.$each((key, value) => made.$set(key, change(value)));
    return made;
  }

  $without<A>(...keys: A): $Record<V> {
    const rest = new $Record<V>();
    rest.$assign(this);
    for (const key of keys) rest.$delete(key);
    return rest;
  }
}

/** What has been added to an object, and its type does not know */
export class $More {
  readonly all = new $Record<unknown>();
  /** How many of the other keys are listed before it, unless all are */
  readonly after = new Map<string, int>();
  /** The order of the keys is not known. */
  isAstray = false;

  placeOf(key: string): int {
    return indexIn(key) !== NO_INDEX ? 0 : (this.after.get(key) ?? 2147483647);
  }
}

export function $addedIn<K>(more: $More | undefined, key: K): unknown {
  return more?.all.$own(nameOf(key));
}

export function $hasAdded<K>(more: $More | undefined, key: K): boolean {
  return more !== undefined && typeof key !== "symbol" && more.all.$hasOwn(key);
}

export function $mustNotBeAdded(more: $More | undefined, name: string): void {
  check(!$hasAdded(more, name));
}

export function $adding<K>(more: $More | undefined, isShut: boolean, key: K, value: unknown, taken: string): $More {
  const name = nameOf(key), kept = more ?? new $More();
  if (!kept.all.$hasOwn(name)) {
    if (isShut) $isRefused("Attempting to define property on object that is not extensible.");
    check(!$isInherited(name) && name !== "then" && name !== "return" && !taken.includes("," + name + ","));
  }
  kept.all.$set(name, value);
  return kept;
}

export function $removeAdded<K>(more: $More | undefined, key: K): boolean {
  if (more === undefined || typeof key === "symbol") return true;
  more.all.$delete(key);
  more.after.delete(nameOf(key));
  return true;
}

export function $freezeMore(more: $More | undefined): void {
  more?.all.$freeze();
}

/** -1: last. -2: nobody knows. */
export function $place(more: $More | undefined, key: string, count: int): void {
  if (count >= 0) more!.after.set(key, count);
  else if (count === -2) more!.isAstray = true;
}

/** A key that the type knows is about to follow `count` others. */
export function $precede(more: $More | undefined, count: int): void {
  if (more !== undefined) for (const key of more.all.$keys()) if (!more.after.has(key)) more.after.set(key, count);
}

export function $precedeUnless(more: $More | undefined, keys: string, code: string): void {
  if (more !== undefined && !keys.includes(code)) $precede(more, keys.length - $firstKey(keys));
}

export function $closeUp(more: $More | undefined, keys: string, code: string): void {
  if (more === undefined || !keys.includes(code)) return;
  const at = keys.indexOf(code) - $firstKey(keys);
  for (const [key, count] of more.after) if (count > at) more.after.set(key, count - 1);
}

export function $strayIfNew(more: $More | undefined): void {
  if (more !== undefined) more.isAstray ||= more.all.$keys().some(key => !more.after.has(key));
}

export function $mappedMore(more: $More | undefined, change): $More | undefined {
  if (more === undefined) return undefined;
  const made = new $More();
  more.all.$each((key, value) => made.all.$set(key, change(value)));
  for (const [key, count] of more.after) made.after.set(key, count);
  made.isAstray = more.isAstray;
  return made;
}

export function $widerRecord<V>(from): $Record<V> {
  const made = new $Record<V>();
  made.$assign(from);
  made.$isBare = from.$isBare;
  made.$isFrozen = from.$isFrozen;
  return made;
}
