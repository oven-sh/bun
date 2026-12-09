// What is done with values of the type `any`
declare function $property(x, key): unknown;
declare function $setProperty(x, key, value): void;

declare function $propertyOfAny(x, key): unknown;
declare function $setPropertyOfAny(x, key, value): void;

export function get(x: unknown, key): unknown {
  if ($isUntyped()) return $propertyOfAny(x, key);
  return $asMade(x, (it): unknown => $propertyIn(it, key, x));
}

export function getByAny(x: unknown, key: unknown): unknown {
  return $propertyOfAny(x, key);
}

export function $propertyApart(it, key: unknown, whole: unknown): unknown {
  "use noinline";
  return $propertyIn(it, key, whole);
}

export function $plainApart(it, key: unknown, whole: unknown): unknown {
  "use noinline";
  return $property(it, key);
}

export function $propertyIn(it, key, whole: unknown): unknown {
  "use inline";
  if ($hasMember(it, "$traps")) return $getThrough(it, key);
  if (isOfGenerators(it, key)) return undefined;
  if ($isUntyped() && !$isLiteral(key) && $mayBeAnything(it) && (typeof key === "symbol" || ($mentions("Proxy()") && typeof key === "string")) && !$isAside(whole, key)) {
    const lent = $memberFor(it, $nameOfKey(key));
    if (lent !== undefined) return lent;
  }
  if ($isUntyped() && !$isLiteral(key) && typeof key === "symbol" && $kindOf(it) === $Kind.OfLibrary) return $beyondUnknown(whole, key);
  if (!$mentions("Proxy()") || $isLiteral(key) || $kindOf(it) === $Kind.Record || ($isUntyped() && $isAside(whole, key))) return $property(it, key);
  const found = $inheritedMember(it, key);
  return found === EMPTY ? $property(it, key) : found;
}

declare function $isLiteral(key): boolean;
declare function $mayBeAnything(x): boolean;

/** What goes through a list, a map or a text lacks these. */
function isOfGenerators(it, key) {
  return $hasMember(it, "$staysOpen") && typeof key === "string" && (key === "return" || key === "throw") && it.$staysOpen;
}

function inheritsTag(it): boolean {
  if ($kindOf(it) === $Kind.OfLibrary) return $classNameOf(it) !== "Date" && !("$pattern" in it);
  return $kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set || $kindOf(it) === $Kind.Typed || typeof it === "bigint" || typeof it === "symbol" || $isPromise(it);
}

export function bySymbol(x: unknown, key): unknown {
  return $asMade(x, (it): unknown => ($hasMember(it, "$traps") ? $getThrough(it, $symbolThrough(key)) : $kindOf(it) === $Kind.Record ? it.$bySymbol(key) : $kindOf(it) === $Kind.Error && $isOpened() && !$hasMember(it, key) ? it.$more.$readFor($atomOf(key), it) : key === "@@iterator" && $kindOf(it) !== $Kind.Instance && $isIterable(it) && !$isAsideAt(x, $atomOf(key)) ? $iteratorMaker(x) : key === "@@toStringTag" && inheritsTag(it) && !$isAsideAt(x, $atomOf(key)) ? $$tagOf(it).slice(8, -1) : $kindOf(it) === $Kind.Function || it == null || ($hasMember(it, key) && !$isAsideAt(x, $atomOf(key))) ? $property(it, key) : $beyondAt(x, $atomOf(key))), key === "@@iterator" || key === "@@toStringTag" ? "all" : "Record Function " + key, (): unknown => ($isOpened() && x instanceof Error ? x.$more.$readFor($atomOf(key), x) : $beyondAt(x, $atomOf(key))));
}

export { bySymbol as $bySymbol };

export function setBySymbol(x: unknown, key, value: unknown): void {
  $asMade(x, it => ($hasMember(it, "$traps") ? $setThrough(it, $symbolThrough(key), value) : $kindOf(it) === $Kind.Record ? it.$setSymbol(key, value) : $kindOf(it) === $Kind.Error && $isOpened() ? it.$more.$writeFor($atomOf(key), value, it) : $kindOf(it) === $Kind.Function || it == null || $kindOf(it) === $Kind.Instance ? $setProperty(it, key, value) : $setBeyondAt(x, $atomOf(key), value)), "Record Function Instance", () => ($isOpened() && x instanceof Error ? x.$more.$writeFor($atomOf(key), value, x) : $setBeyondAt(x, $atomOf(key), value)));
}

type List = $Placed<unknown[]>;
declare function $rawAt(list, i: int): unknown;
declare function $is<T>(x: unknown): boolean;

export function $mayBeSpread(x: unknown): void {
  if ($is<List>(x)) $mayBeArguments((x as List).length);
}

export function $readName(x: unknown, key): unknown {
  "use inline";
  return x instanceof $Record ? x.$get(key) : get(x, key);
}

export function $readSymbol(x: unknown, key): unknown {
  "use inline";
  return x instanceof $Record ? x.$bySymbol(key) : bySymbol(x, key);
}

export function $lengthOfAny(x: unknown, key): unknown {
  "use inline";
  return $is<List>(x) ? (x as List).length : typeof x === "string" ? x.length : get(x, key);
}

export function $writeName(x: unknown, key, value: unknown): void {
  "use inline";
  if (x instanceof $Record) x.$set(key, value);
  else set(x, key, value);
}

export function $writeSymbol(x: unknown, key, value: unknown): void {
  "use inline";
  if (x instanceof $Record) x.$setSymbol(key, value);
  else setBySymbol(x, key, value);
}

export function $writeNameLaxly(x: unknown, key, value: unknown): void {
  "use inline";
  $beLax(2);
  try {
    $writeName(x, key, value);
  } catch (e) {
    $forgive(e);
  }
}

export function $writeSymbolLaxly(x: unknown, key, value: unknown): void {
  $beLax(2);
  try {
    $writeSymbol(x, key, value);
  } catch (e) {
    $forgive(e);
  }
}

function setLaxly<K>(x: unknown, key: K, value: unknown): void {
  $beLax(2);
  try {
    set(x, key, value);
  } catch (e) {
    $forgive(e);
  }
}

export { setLaxly as $setLaxly };

export function $removeLaxly<K>(x: unknown, key: K): boolean {
  $beLax(2);
  try {
    const isGone = remove(x, key);
    $beLax(0);
    return isGone;
  } catch (e) {
    $forgive(e);
    return false;
  }
}

/** -1 for what is no index */
function placeOf<K>(key: K): int {
  "use inline";
  if ($isDynamic(key)) return isInt32(key) ? key : -1;
  return key >>> 0 === key ? key >>> 0 : -1;
}

export function $placeAmongNumbers(key: unknown): i32 {
  "use inline";
  return isInt32(key) ? key : placeNamed(key);
}

function placeNamed(key: unknown): i32 {
  if (typeof key === "number") return $placeInList(key);
  const text = $textOf(key), i = $toNumber(text);
  if ($str(i) === text) return $placeInList(i);
  check(key == null || typeof key === "boolean" || text.length < 2 || text.includes(" ") || text.includes(","));
  return -1;
}

export function $readNumber(list: List, i: int): unknown {
  "use inline";
  if (i >= 0 && i < list.length) {
    const found = $rawAt(list, i), asked = found;
    if (typeof asked === "number") return found;
  }
  return readOther(list, i);
}

function readOther(list: List, i: int): unknown {
  "use cold";
  return $readList(list, i);
}

export function $readItem<K>(x: unknown, key: K): unknown {
  "use inline";
  const i = placeOf(key);
  if ($is<List>(x) && i >= 0 && i < (x as List).length) return (x as List)[i];
  if ($mentions("Float64Array") && $is<$Placed<Float64Array>>(x) && i >= 0 && i < (x as $Placed<Float64Array>).length) return (x as $Placed<Float64Array>)[i];
  if ($mentions("Int32Array") && $is<$Placed<Int32Array>>(x) && i >= 0 && i < (x as $Placed<Int32Array>).length) return (x as $Placed<Int32Array>)[i];
  if ($mentions("Uint8Array") && $is<$Placed<Uint8Array>>(x) && i >= 0 && i < (x as $Placed<Uint8Array>).length) return (x as $Placed<Uint8Array>)[i];
  if ($mentions("Uint32Array") && $is<$Placed<Uint32Array>>(x) && i >= 0 && i < (x as $Placed<Uint32Array>).length) return (x as $Placed<Uint32Array>)[i];
  if ($mentions("Uint16Array") && $is<$Placed<Uint16Array>>(x) && i >= 0 && i < (x as $Placed<Uint16Array>).length) return (x as $Placed<Uint16Array>)[i];
  return $isUntyped() && ($isDynamic(key) || typeof key !== "number") ? getByAny(x, key) : get(x, key);
}

export function $writeItem<K>(x: unknown, key: K, value: unknown, isLax: boolean): void {
  "use inline";
  const i = placeOf(key);
  if ($noneIsShut() && $is<List>(x) && i >= 0 && i < (x as List).length) return void ((x as List)[i] = value);
  if ($noneIsShut() && $is<List>(x) && i === (x as List).length) return void (x as List).push(value);
  if ($mentions("Float64Array") && $is<$Placed<Float64Array>>(x) && i >= 0 && i < (x as $Placed<Float64Array>).length && typeof value === "number") return void ((x as $Placed<Float64Array>)[i] = value);
  if ($mentions("Int32Array") && $is<$Placed<Int32Array>>(x) && i >= 0 && i < (x as $Placed<Int32Array>).length && typeof value === "number") return void ((x as $Placed<Int32Array>)[i] = value | 0);
  if ($mentions("Uint8Array") && $is<$Placed<Uint8Array>>(x) && i >= 0 && i < (x as $Placed<Uint8Array>).length && typeof value === "number") return void ((x as $Placed<Uint8Array>)[i] = value & 255);
  if ($mentions("Uint32Array") && $is<$Placed<Uint32Array>>(x) && i >= 0 && i < (x as $Placed<Uint32Array>).length && typeof value === "number") return void ((x as $Placed<Uint32Array>)[i] = value >>> 0);
  if ($mentions("Uint16Array") && $is<$Placed<Uint16Array>>(x) && i >= 0 && i < (x as $Placed<Uint16Array>).length && typeof value === "number") return void ((x as $Placed<Uint16Array>)[i] = value & 65535);
  if (isLax) setLaxly(x, key, value);
  else set(x, key, value);
}

/** For a loop */
export class $Over implements Value {
  private at: int = 0;
  private item: unknown = undefined;
  private readonly list: List | null;
  private readonly rest: Generator<unknown> | null;

  constructor(x: unknown, asker: int) {
    this.list = $is<List>(x) && $methodAside(x, "@@iterator") === undefined ? (x as List) : null;
    this.rest = this.list === null ? $overMade(x, asker) : null;
  }

  $next(): boolean {
    "use inline";
    if (this.list === null) return this.rest!.$next();
    const { list, at } = this;
    if (at >= list.length) return false;
    this.item = list[at];
    this.at = at + 1;
    return true;
  }

  $cur(): unknown {
    "use inline";
    return this.list === null ? this.rest!.$cur() : this.item;
  }

  $close(): void {
    "use inline";
    this.rest?.$leave();
  }
}

/** `[] = x` */
export function $lookInto(x: unknown): void {
  if (!(x instanceof $Record)) return new $Taker(x, 1).$close();
  const it = x[Symbol.iterator]();
  if ($is<Generator<unknown>>(it)) (it as Generator<unknown>).$leave();
  else $shutDown(it);
}

/** For a pattern */
export class $Taker implements Value {
  private at: int = 0;
  private isDone = false;
  private readonly list: List | null;
  private readonly rest: Generator<unknown> | null;

  constructor(x: unknown, asker: int) {
    this.list = $is<List>(x) && $methodAside(x, "@@iterator") === undefined ? (x as List) : null;
    this.rest = this.list === null ? $overMade(x, asker) : null;
  }

  $take(): unknown {
    "use inline";
    if (this.list === null) return this.other();
    const { list, at } = this;
    if (this.isDone || at >= list.length) return void (this.isDone = true);
    this.at = at + 1;
    return list[at];
  }

  private other(): unknown {
    if (this.isDone) return undefined;
    this.isDone = true;
    if (!this.rest!.$next()) return undefined;
    this.isDone = false;
    return this.rest!.$cur();
  }

  $rest(): List {
    const all: List = [];
    for (let item = this.$take(); !this.isDone; item = this.$take()) all.push(item);
    return all;
  }

  $close(): void {
    "use inline";
    if (this.list === null && !this.isDone) this.rest!.$leave();
  }
}

declare function $atomOf(name): i32;
declare function $hasMethod(x, key): boolean;

declare function $isMethod(x, key): boolean;

function someMethod(): unknown {
  return () => {};
}

export function probe(x: unknown, key): unknown {
  return $asMade(x, (it): unknown => {
    if ($kindOf(it) === $Kind.Record) return !it.$isBare && key !== "__proto__" && $isInherited(key) && !it.$hasOwn(key) ? someMethod() : key.startsWith("@@") ? undefined : $propertyIn(it, key, x);
    return $isMethod(it, key) ? someMethod() : $propertyIn(it, key, x);
  });
}

export function $canBeCalled(x: unknown, key): true | undefined {
  return $asMade(x, (it): true | undefined => (check(!$hasMember(it, "$traps")), !isOfGenerators(it, key) && ($hasMethod(it, key) || $isMethod(it, key) || $property(it, key) != null) ? true : undefined), "$staysOpen " + key, (): true | undefined => (get(x, key) != null ? true : undefined));
}

export function set(x: unknown, key, value): void {
  if ($isUntyped()) $setPropertyOfAny(x, key, value);
  else $asMade(x, it => ($hasMember(it, "$traps") ? $setThrough(it, key, value) : $setProperty(it, key, value)));
}

export function has(key, x: unknown): boolean {
  return $hasKey(x, key);
}

export function remove(x: unknown, key): boolean {
  return $asMade(x, (it): boolean => ($hasMember(it, "$traps") ? $removeThrough(it, key) : $removed(it, key)), "Function Record Object Instance Error List", (): boolean => $removeBeyond(x, key));
}

declare function $memberFor(x, key: string): unknown;

export function $itemOfAny<T, K>(list: T, key: K): unknown {
  if (typeof key === "string" && key === "length") return list.length;
  if ($isUntyped() && typeof key === "symbol") return check(key === $$wellKnown("@@iterator") || $kindOf(list) !== $Kind.Typed), key === $$wellKnown("@@iterator") ? $iteratorMaker(typeof list === "string" ? "" : $kindOf(list) === $Kind.Typed ? check(false) : $vague<Gc<unknown[]>>([])) : undefined;
  if ($isUntyped() && $mentions("[]()") && typeof key === "string" && $memberFor(list, $nameOfKey(key)) !== undefined) return $memberFor(list, key);
  const i = typeof key === "number" ? key : $toNumber($keyText(key));
  if (!$isGuest() && typeof key === "string" && $str(i) !== key) return void $mustNotBeAmong(key, $membersOfList(list));
  check(typeof key === "number" || $str(i) === key);
  if ($isTuple(list)) {
    let k = 0;
    for (const item of list) if (k++ === i) return item;
    return undefined;
  }
  $mustNotBeSunk($kindOfItems(list), i);
  return i >>> 0 === i && i < list.length ? list[i >>> 0] : undefined;
}

/** `NaN` unless it is a number or the text of one */
function numberNamed<K>(key: K): number {
  if (typeof key === "number") return key;
  if (typeof key === "symbol") return NaN;
  const text = $textOf(key), i = $toNumber(text);
  return $str(i) === text ? i : NaN;
}

export function $memberOrMore<T, K>(it: T, key: K, whole: unknown): unknown {
  return ($mentions("[]()") && typeof key === "string" && !$isAside(whole, key) ? $memberFor(it, $nameOfKey(key)) : undefined) ?? $beyondUnknown(whole, key);
}

export function $itemOrMore<T, K, M>(list: T, key: K, whole: unknown, made: M): unknown {
  const i = numberNamed(key);
  if ((i >>> 0 === i && i < 4294967295) || (i === i && $kindOf(list) === $Kind.Typed)) return $itemOfAny(list, i);
  if (typeof key === "number") return $lookAside(whole)?.$getFor(key, whole);
  if (key === "length") return list.length;
  const own: unknown[] = [];
  if ($hasMember(made, "$items") && $hasMember(made, "groups")) $eachOfMatch(made, (name, value) => void (name === key && own.push(value)));
  if ($classNameOf(made) === "$Strings" && key === "raw") return made.raw;
  return own.length > 0 ? own[0] : $memberOrMore(made, key, whole);
}

export function $partOfMatch<M, K>(m: M, key: K, hasSide: boolean): unknown {
  const isOwn = typeof key === "string" && !($isUntyped() && hasSide && $isAside($vague(m), key));
  if ($hasMember(m, "raw") && isOwn && key === "raw") return m.raw;
  if ($hasMember(m, "groups") && isOwn && key === "groups") return m.groups;
  if ($hasMember(m, "index") && isOwn && key === "index") return m.index;
  if ($hasMember(m, "index") && isOwn && key === "input") return m.input;
  if ($hasMember(m, "index") && $mentions("indices") && isOwn && key === "indices") return m.indices;
  return $isUntyped() && hasSide ? $itemOrMore(m.$items, key, $vague(m), m) : $itemOfAny(m.$items, key);
}

export function $putOrMore<T, K>(list: T, key: K, value: unknown, whole: unknown): void {
  const i = numberNamed(key);
  if ($kindOf(list) === $Kind.Typed && (i === i || typeof key === "number")) return typeof list[0] === "bigint" ? $putAt(list, i, value as T[0]) : $putAt(list, i, toNumber(value));
  if ($kindOf(list) !== $Kind.Typed && i >>> 0 === i && i < 4294967295) return $putAt(list, i, value as T[0]);
  if ($kindOf(list) !== $Kind.Typed && key === "length") return $writeName(whole, "length", value);
  $setBeyond(whole, key, value);
}

/** By the letter, so that it stops where JavaScript does */
export function $changeShut(name: string, list: unknown, args: Gc<unknown[]>): unknown {
  try {
    return $changeLike(name, list, args);
  } catch (e) {
    if (e instanceof TypeError && e.message === "Array length is not writable") throw new TypeError("Attempted to assign to readonly property.");
    throw e;
  }
}

export function $removeFromList<K>(list: List, key: K): boolean {
  const i = numberNamed(key);
  if (key === "length" || (i < list.length && ($hasBeenFrozen(list) || $staysIn(list, $str(i))) && !$isHole(list, i))) $isRefused("Unable to delete property.");
  if ($mentions("%seals")) $dropRule(list, $str(i));
  return i >>> 0 === i ? $makeHole(list, i) : $removeBeyond(list, key);
}

export function $readList<K>(list: List, key: K): unknown {
  "use inline";
  const i = placeOf(key);
  return i >= 0 && i < list.length ? list[i] : $isDynamic(key) || typeof key !== "number" ? getByAny(list, key) : get(list, key);
}

export function $writeList<K>(list: List, key: K, value: unknown): void {
  "use inline";
  const i = placeOf(key);
  if ($noneIsShut() && i >= 0 && i < list.length) list[i] = value;
  else if ($noneIsShut() && i === list.length) list.push(value);
  else set(list, key, value);
}

export function $putAt<T, K, V>(list: T, key: K, value: V): void {
  if (!$isGuest() && $kindOf(list) === $Kind.List && !$isTuple(list) && typeof key === "string" && key === "length" && ($isUntyped() || typeof value === "number")) return $setProperty(list, "length", value);
  const i = typeof key === "number" ? key : $toNumber($keyText(key));
  check((i >>> 0 === i || $kindOf(list) === $Kind.Typed) && (typeof key === "number" || $str(i) === key));
  if ($kindOf(list) === $Kind.Typed) {
    if (i >>> 0 !== i || i >= list.length) return;
    if ("$put" in list) list.$put(i >>> 0, value);
    else if ("$items" in list) list.$items[i >>> 0] = value;
    else list[i >>> 0] = value;
  } else list.$set(i >>> 0, value);
}

export function $restOfAny<A>(x: unknown, ...keys: A): unknown {
  const rest: $Shared<$Record<unknown>> = new $Record<unknown>();
  if ($mentions("Proxy()") && $trapsOf(x) !== null) {
    const except: unknown[] = [];
    for (const key of keys) except.push(key);
    $eachThrough(x, true, except, (key, value) => rest.$define($keyOf(key), value));
    return rest;
  }
  rest.$assign(x);
  for (const key of keys) rest.$delete(key);
  return rest;
}

export function $vague<T>(x: Own<T>): unknown {
  return x;
}

function primitive(x: unknown): unknown {
  if (x === null || ($typeof(x) !== "object" && $typeof(x) !== "function")) return x;
  if (!$mentions("%sloppy")) return $primitiveOf(x);
  const was = $laxity(), made = $primitiveOf(x);
  $beLax(was);
  return made;
}

function mixed(op: int): never {
  if (op === 11) throw new TypeError("BigInt does not support >>> operator");
  throw new TypeError("Invalid mix of BigInt and other type in " + "addition|subtraction|multiplication|division|remainder|exponentiation|bitwise 'and' operation|bitwise 'or' operation|bitwise 'xor' operation|left shift operation|signed right shift operation".split("|")[op] + ".");
}

function otherBeside(x: unknown, op: int): number {
  "use noinline";
  const it = toNumeric(x);
  return typeof it === "number" ? it : mixed(op);
}

/** The other operand is a number. */
export function $numberBeside(x: unknown, op: int): number {
  "use inline";
  return typeof x === "number" ? x : otherBeside(x, op);
}

export function $bitsBeside(x: unknown, op: int): i32 {
  "use inline";
  return isInt32(x) ? x : $numberBeside(x, op) | 0;
}

function otherNumber(x: unknown): number {
  "use cold";
  return $plus(x);
}

export function toNumber(x: unknown): number {
  "use inline";
  return typeof x === "number" ? x : otherNumber(x);
}

export { toNumber as $numberFor };

export function $numberOrNothing(x: unknown): number | undefined {
  return x === undefined ? x : toNumber(x);
}

export function $bitsFor(x: unknown): i32 {
  "use inline";
  return isInt32(x) ? x : toNumber(x) | 0;
}

export function $countFor(x: unknown): number {
  "use inline";
  return 0 + toNumber(x);
}

export function $countOrNothing(x: unknown): number | undefined {
  return x === undefined ? x : $countFor(x);
}

export function $wholeFor(x: unknown): int {
  return $integerOf(toNumber(x));
}

export function $wholeOrNothing(x: unknown): int | undefined {
  return x === undefined ? x : $wholeFor(x);
}

export function $textFor(x: unknown): string {
  "use inline";
  return typeof x === "string" ? x : $textOf(x);
}

export function $unlessMissing(x: unknown, look: (x: unknown, name: string) => unknown, name: string): unknown {
  "use inline";
  return x === undefined ? x : look(x, name);
}

export function $textOrNothing(x: unknown): string | undefined {
  return x === undefined ? x : $textFor(x);
}

/** It is converted once. */
export function keyFor(x: unknown, key: unknown): unknown {
  return x == null || !$$isObject(key) ? key : $isUntyped() ? $keyOf(key) : $textOf(key);
}

export function summand(x: unknown): string {
  return typeof x === "string" ? x : $textOf(primitive(x));
}

export function $mustBeEntry<T>(x: T, why: string): void {
  if (($isDynamic(x) || typeof x === "string") && (x === null || ($typeof(x) !== "object" && $typeof(x) !== "function"))) throw new TypeError(why);
}

export function $pairIn(x: unknown, asker: string): [unknown, unknown] {
  $mustBeEntry(x, asker === "Map." || asker === "Map<" ? "Type error" : asker === "Weak" ? "WeakMap requires that an entry be an Object." : $unknownMessage());
  return [get(x, 0), get(x, 1)];
}

export function $recordOfAny(from): $Record<unknown> {
  const made = new $Record<unknown>();
  made.$isBare = from.$isBare;
  made.$assign(from);
  return made;
}

export function toNumeric(x: unknown): unknown {
  if (typeof x === "number" || typeof x === "bigint") return x;
  const it = forOrder(x);
  return typeof it === "bigint" ? it : toNumber(it);
}

export { toNumeric as $numericOf };

export function stepped(x: unknown, isUp: boolean): unknown {
  return typeof x === "bigint" ? x + $bigOfInt(isUp ? 1 : -1) : (x as number) + (isUp ? 1 : -1);
}

export function neg(x: unknown): unknown {
  const it = toNumeric(x);
  return typeof it === "bigint" ? -it : -toNumber(it);
}

export function bitNot(x: unknown): unknown {
  const it = toNumeric(x);
  return typeof it === "bigint" ? ~it : ~toNumber(it);
}

// By the numbers of the operators in compiler/ir.ts

export function op0(a: unknown, b: unknown): unknown {
  "use inline";
  return isInt32(a) && isInt32(b) ? a + b : typeof a === "number" && typeof b === "number" ? a + b : otherSum(a, b);
}

export function beforeDouble(a: unknown, b: number): unknown {
  "use inline";
  return typeof a === "number" ? a + b : otherSum(a, b);
}

export function afterDouble(a: number, b: unknown): unknown {
  "use inline";
  return typeof b === "number" ? a + b : otherSum(a, b);
}

export function beforeWhole(a: unknown, b): unknown {
  "use inline";
  return isInt32(a) ? a + b : typeof a === "number" ? a + b : otherSum(a, b);
}

export function afterWhole(a, b: unknown): unknown {
  "use inline";
  return isInt32(b) ? a + b : typeof b === "number" ? a + b : otherSum(a, b);
}

export function sumForNumber(a, b): number {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a + b : numberOfSum(a, b);
}

export function sumForBits(a, b): i32 {
  "use inline";
  if ($isDynamic(a) && $isDynamic(b)) return isInt32(a) && isInt32(b) ? (a + b) | 0 : sumForNumber(a, b) | 0;
  if ($isDynamic(a)) return isInt32(a) ? (a + b) | 0 : sumForNumber(a, b) | 0;
  return isInt32(b) ? (a + b) | 0 : sumForNumber(a, b) | 0;
}

export function oneMore(x: unknown): unknown {
  "use inline";
  return isInt32(x) ? x + 1 : toNumber(x) + 1;
}

export function oneLess(x: unknown): unknown {
  "use inline";
  return isInt32(x) ? x - 1 : toNumber(x) - 1;
}

function numberOfSum(a: unknown, b: unknown): number {
  "use cold";
  return toNumber(otherSum(a, b));
}

function otherSum(a: unknown, b: unknown): unknown {
  "use noinline";
  const x = primitive(a), y = primitive(b);
  if (typeof x === "string" || typeof y === "string") return $textOf(x) + $textOf(y);
  if (typeof x === "bigint" || typeof y === "bigint") return typeof x === "bigint" && typeof y === "bigint" ? x + y : mixed(0);
  return toNumber(x) + toNumber(y);
}

export function op1(a: unknown, b: unknown): unknown {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const x = toNumeric(a), y = toNumeric(b);
  return typeof x === "number" && typeof y === "number" ? x - y : typeof x === "bigint" && typeof y === "bigint" ? x - y : mixed(1);
}

export function op2(a: unknown, b: unknown): unknown {
  if (typeof a === "number" && typeof b === "number") return a * b;
  const x = toNumeric(a), y = toNumeric(b);
  return typeof x === "number" && typeof y === "number" ? x * y : typeof x === "bigint" && typeof y === "bigint" ? x * y : mixed(2);
}

export function op3(a: unknown, b: unknown): unknown {
  if (typeof a === "number" && typeof b === "number") return a / b;
  const x = toNumeric(a), y = toNumeric(b);
  return typeof x === "number" && typeof y === "number" ? x / y : typeof x === "bigint" && typeof y === "bigint" ? x / y : mixed(3);
}

export function op4(a: unknown, b: unknown): unknown {
  if (typeof a === "number" && typeof b === "number") return a % b;
  const x = toNumeric(a), y = toNumeric(b);
  return typeof x === "number" && typeof y === "number" ? x % y : typeof x === "bigint" && typeof y === "bigint" ? x % y : mixed(4);
}

export function op5(a: unknown, b: unknown): unknown {
  if (typeof a === "number" && typeof b === "number") return a ** b;
  const x = toNumeric(a), y = toNumeric(b);
  return typeof x === "number" && typeof y === "number" ? x ** y : typeof x === "bigint" && typeof y === "bigint" ? x ** y : mixed(5);
}

export function op6(a: unknown, b: unknown): unknown {
  if (typeof a === "number" && typeof b === "number") return a & b;
  const x = toNumeric(a), y = toNumeric(b);
  return typeof x === "number" && typeof y === "number" ? x & y : typeof x === "bigint" && typeof y === "bigint" ? x & y : mixed(6);
}

export function op7(a: unknown, b: unknown): unknown {
  if (typeof a === "number" && typeof b === "number") return a | b;
  const x = toNumeric(a), y = toNumeric(b);
  return typeof x === "number" && typeof y === "number" ? x | y : typeof x === "bigint" && typeof y === "bigint" ? x | y : mixed(7);
}

export function op8(a: unknown, b: unknown): unknown {
  if (typeof a === "number" && typeof b === "number") return a ^ b;
  const x = toNumeric(a), y = toNumeric(b);
  return typeof x === "number" && typeof y === "number" ? x ^ y : typeof x === "bigint" && typeof y === "bigint" ? x ^ y : mixed(8);
}

export function op9(a: unknown, b: unknown): unknown {
  if (typeof a === "number" && typeof b === "number") return a << b;
  const x = toNumeric(a), y = toNumeric(b);
  return typeof x === "number" && typeof y === "number" ? x << y : typeof x === "bigint" && typeof y === "bigint" ? x << y : mixed(9);
}

export function op10(a: unknown, b: unknown): unknown {
  if (typeof a === "number" && typeof b === "number") return a >> b;
  const x = toNumeric(a), y = toNumeric(b);
  return typeof x === "number" && typeof y === "number" ? x >> y : typeof x === "bigint" && typeof y === "bigint" ? x >> y : mixed(10);
}

export function op11(a: unknown, b: unknown): unknown {
  const x = toNumeric(a), y = toNumeric(b);
  return typeof x === "number" && typeof y === "number" ? x >>> y : mixed(11);
}

function orderOf(left: unknown, right: unknown): number {
  const a = forOrder(left), b = forOrder(right);
  if (typeof a === "string" && typeof b === "string") return $compare(a, b);
  if (typeof a === "bigint" || typeof b === "bigint") return $bigOrder(a, b);
  const x = toNumber(a), y = toNumber(b);
  return x < y ? -1 : x > y ? 1 : x === y ? 0 : NaN;
}

function forOrder(x: unknown): unknown {
  if (x === null || ($typeof(x) !== "object" && !($isUntyped() && $typeof(x) === "function"))) return x;
  return $asMade(x, (it): unknown => {
    if ($hasMember(it, "$shape")) return $primitiveFor(it, "number");
    if ($kindOf(it) === $Kind.Function && $isUntyped()) return $primitiveOfHeld(it, "number");
    if ($isUntyped() && $methodAside(it, "@@toPrimitive") !== undefined) return $plainly($call1($methodAside(it, "@@toPrimitive"), it, "number"));
    if ($isUntyped() && $methodAside(it, "valueOf") !== undefined) return $plainly($call0($methodAside(it, "valueOf"), it));
    if ($hasMember(it, "$number")) return it.$number();
    if ($hasMember(it, "@@toPrimitive")) return $plainly(it[Symbol.toPrimitive]("number"));
    if ($kindOf(it) === $Kind.Record && $methodIn(it, "valueOf") !== undefined) return $plainly($methodIn(it, "valueOf").call(it));
    return $hasMember(it, "valueOf") ? $plainly(it.valueOf()) : $textOf(it);
  }, "Function Record Error $number @@toPrimitive valueOf", (): unknown => $primitiveBeside(x, "number"));
}

export function op17(a: unknown, b: unknown): boolean {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a < b : orderOf(a, b) < 0;
}

export function op18(a: unknown, b: unknown): boolean {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a <= b : orderOf(a, b) <= 0;
}

export function op19(a: unknown, b: unknown): boolean {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a > b : orderOf(a, b) > 0;
}

export function op20(a: unknown, b: unknown): boolean {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a >= b : orderOf(a, b) >= 0;
}

/** What a typed array is made from, as a length or as something with items */
export function $toFillWith(from: unknown): unknown {
  "use inline";
  return isInt32(from) && from >= 0 ? from : toFillWith(from);
}

function toFillWith(from: unknown): unknown {
  if (from !== null && (typeof from === "object" || typeof from === "function")) return $asMade(from, (it): boolean => $kindOf(it) === $Kind.List || $kindOf(it) === $Kind.Typed) ? from : Array.from($$toCollect(from));
  const count = Math.trunc($numberOf(from)) || 0;
  if (count < 0 || count > 9007199254740991) throw new RangeError(count < 0 ? "length cannot be negative" : "length larger than (2 ** 53) - 1");
  return count;
}
