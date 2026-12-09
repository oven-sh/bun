import { $typedAddress } from "../primitives.ts";

/** The enumerable ones of its own */
export function $eachProperty(x, visit): void {
  if (!$isUntyped() || !$isDynamic(x) || $mentions("%mixed") || $isGuest()) eachAsMade(x, visit);
  else if (x instanceof $Record) eachAsMade(x, visit);
  else eachOfAny(x, (key, value) => void visit(key, value));
}

function eachOfAny(x: unknown, visit: (key: string, value: unknown) => void): void {
  eachAsMade(x, visit);
}

function isClosedClass(it) {
  return ($kindOf(it) === $Kind.Class || $isMeta(it)) && (!$isOpened() || $mentions("%mixed"));
}

function eachAsMade(x, visit): void {
  $asMade(x, it => {
    if ($isUntyped()) $eachAside(it, true, visit);
    if ($kindOf(it) === $Kind.Foreign || (($kindOf(it) === $Kind.Function || $kindOf(it) === $Kind.Class) && $isGuest())) {
      for (const key of $keysByJs($anyOf(it))) visit(key, $anyOf(it)[key]);
    } else if (isClosedClass(it)) {
      $leaveClosed("The fields of a class are gone through");
    } else if ($hasMember(it, "$traps")) {
      $eachThrough(it, false, [], (key, value) => visit(key as string, value));
    } else if ($kindOf(it) === $Kind.Object) {
      $eachField(it, visit);
    } else if (typeof it === "string" || $kindOf(it) === $Kind.List || $kindOf(it) === $Kind.Typed) {
      let i = 0;
      $mustTellHoles(it);
      $mustNotBeSunk($kindOfItems(it), -1);
      if (typeof it === "string") for (; i < it.length; i++) visit($str(i), it[i]);
      else if ($isUntyped() || $tellsHoles(it)) for (const item of it) $isHole(it, i++) || visit($str(i - 1), item);
      else for (const item of it) visit($str(i++), item);
      if ($hasMember(it, "$items") && $hasMember(it, "groups")) $eachOfMatch(it, visit);
    } else if ($kindOf(it) === $Kind.Record) {
      if ($hasMember(it, "$shape")) it.$each(visit);
      else for (const key of it.$keysLeft()) visit(key, it.$get(key));
    } else if ($hasMember(it, "$lateKeys")) {
      eachOfError(it, visit);
    } else if ($kindOf(it) === $Kind.Instance || $kindOf(it) === $Kind.Error) {
      $eachField(it, visit);
      if ($hasMember(it, "$eachAdded")) it.$eachAdded(visit);
    } else if ($kindOf(it) === $Kind.Function && $isUntyped()) {
      $eachGivenTo(it, (key, value) => visit(key, value));
    } else if ($kindOf(it) === $Kind.OfLibrary) {
      if ($hasMember(it, "$eachOwn")) it.$eachOwn(visit);
      else check(isOfLanguage(it) || OWN_NOTHING.includes(" " + $classNameOf(it) + " "));
    }
    if ($isUntyped()) $eachAside(it, false, visit);
  }, "Object List Typed Record Instance Error Function $eachOwn", () => ($eachAside(x, true, visit), check(ownsNothing(x)), $eachAside(x, false, visit)));
}

export function $eachOfMatch(m, visit): void {
  if (!$hasMember(m, "index")) return void visit("groups", m.groups);
  if (m.index === undefined) return;
  visit("index", m.index), visit("input", m.input), visit("groups", m.groups);
  if ($mentions("indices") && m.indices !== undefined) visit("indices", m.indices);
}

function errorHas(e, key: string): boolean {
  if (key === "message" && $hasMember(e, "$inheritsName")) return false;
  if (key === "message" && !$hasMember(e, "$lateKeys")) return check(e.message !== ""), true;
  if (key === "errors" ? $hasMember(e, "errors") : (key === "error" || key === "suppressed") && $hasMember(e, "suppressed")) return true;
  let has = key === "stack" || PLACES.includes(" " + key + " ") || ($hasMember(e, "$lateKeys") && e.$timeOf(key) !== 0);
  $eachField(e, (name, value) => void (has ||= name === key));
  return has;
}

function eachOfError(e, visit): void {
  const late = e.$lateKeys();
  let next = 0, count = 0;
  if ($hasMember(e, "$eachOwn")) e.$eachOwn(() => void count--);
  $eachField(e, (key, value) => {
    next = e.$eachLate(late, next, count++, visit);
    visit(key, value);
  });
  e.$eachLate(late, next, 2 ** 30, visit);
}

const PLACES = " line column sourceURL originalLine originalColumn ";
const OF_LANGUAGE = " Date RegExp $GlobalRegExp WeakMap WeakSet WeakRef AsyncGenerator ArrayBuffer SharedArrayBuffer DataView NumberFormat Collator ";
const OWN_NOTHING = " URL URLSearchParams AbortController AbortSignal EventTarget TextEncoder TextDecoder Timeout Immediate BunFile ";

/** No loop finds a key in it. */
function ownsNothing(x: unknown): boolean {
  return $asMade(x, (it): boolean => isOfLanguage(it) || OWN_NOTHING.includes(" " + $classNameOf(it) + " "), "OfLibrary", (): boolean => true);
}

function isOfLanguage<T>(it: T): boolean {
  return $isPromise(it) || $hasMember(it, "$next") || OF_LANGUAGE.includes(" " + $classNameOf(it) + " ");
}

export function $hasBeenFrozen(x: unknown): boolean {
  return $asMade(x, (it): boolean => !$isTuple(it) && ($kindOf(it) === $Kind.List || $kindOf(it) === $Kind.Instance) && $isMarkedFrozen(it) === true);
}

function hasItem<T, K>(list: T, key: K): boolean {
  if (typeof key === "symbol") return false;
  $mustTellHoles(list);
  const i = typeof key === "number" ? key : $toNumber($keyText(key));
  $mustNotBeSunk($kindOfItems(list), i < 0 ? -1 : 0);
  if (i >>> 0 === i && (typeof key === "number" || $str(i) === key)) return i < list.length && !$isHole(list, i >>> 0);
  let isOfMatch = false;
  if ($hasMember(list, "$items") && $hasMember(list, "groups")) $eachOfMatch(list, name => void (isOfMatch ||= name === key));
  if (isOfMatch) return true;
  if ($hasMember(list, "$items") && $hasMember(list, "raw") && key === "raw") return true;
  return key === "length" && $kindOf(list) !== $Kind.Typed;
}

export function $has<T, K>(x: T, key: K): boolean {
  return $isUntyped() && $isDynamic(x) ? isOwnedByAny(x, key) : $isUntyped() && $isDynamic(key) ? isOwnedBy(x, $keyOf(key)) : isOwnedBy(x, key);
}

function isOwnedByAny(x: unknown, key: unknown): boolean {
  "use noinline";
  return isOwnedBy(x, $keyOf(key));
}

function isOwnedBy<T, K>(x: T, key: K): boolean {
  return $asMade(x, (it): boolean => {
    if ($kindOf(it) === $Kind.Foreign || (($kindOf(it) === $Kind.Function || $kindOf(it) === $Kind.Class) && $isGuest())) return $global("Object").hasOwn(it, key) as boolean;
    if (isClosedClass(it)) $leaveClosed("A class is asked what it has");
    if ($hasMember(it, "$traps")) return $ownsThrough(it, key);
    if ($isUntyped() && $sideOf(it)?.$hasOwn($keyOf(key)) === true) return true;
    if ($isUntyped() && ($kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set || $isPromise(it) || " Date Generator AsyncGenerator WeakMap WeakSet WeakRef ArrayBuffer DataView ".includes(" " + $classNameOf(it) + " "))) return false;
    if ($isUntyped() && $hasMember(it, "$pattern")) return key === "lastIndex";
    if (typeof it === "string" || $kindOf(it) === $Kind.List || $kindOf(it) === $Kind.Typed) return hasItem(it, key);
    if ($kindOf(it) === $Kind.Object || $kindOf(it) === $Kind.Record || $kindOf(it) === $Kind.Instance) return $hasOwn(it, key);
    if ($kindOf(it) === $Kind.Function && $isUntyped()) return $isGivenTo(it, key);
    if ($kindOf(it) === $Kind.Error && $isOpened() && $classNameOf(it).endsWith("Error") && !$hasMember(it, "code")) return it.$isPlace(key) && it.$place(), it.$more.$hasOwn(key);
    if ($kindOf(it) === $Kind.Error && !$isOpened()) return typeof key !== "symbol" && errorHas(it, $keyText(key));
    check($kindOf(it) === $Kind.Primitive && it != null);
    return false;
  }, "List Typed Object Record Instance Function Error $pattern", (): boolean => $lookAside(x)?.$hasOwn($keyOf(key)) === true || (check(" Map Set Promise Date Generator AsyncGenerator WeakMap WeakSet WeakRef ArrayBuffer DataView ".includes(" " + $makerCalled(x) + " ")), false));
}

declare function $goesBeyondTypes(why: string): void;
declare function $hasAnywhere(x, key): boolean;
declare function $assignAll(target, source, code?: int): void;
declare function $setProperty(x, key, value): void;
declare function $freeze(x): void;
declare function $isMarkedFrozen(x);
declare function $remade(x, change);

const OF_LISTS =
  " at concat copyWithin entries every fill filter find findIndex findLast findLastIndex flat flatMap forEach includes indexOf join keys lastIndexOf map pop push reduce reduceRight reverse shift slice some sort splice toReversed toSorted toSpliced unshift values with ";

/** `key in x` */
const OF_MAPS = " size clear delete entries forEach get getOrInsert getOrInsertComputed has keys set values ";
const OF_SETS = " size add clear delete difference entries forEach has intersection isDisjointFrom isSubsetOf isSupersetOf keys symmetricDifference union values ";

export function $hasKey(x, key): boolean {
  return $isUntyped() && $isDynamic(x) && !$isLiteral(key) ? isInAny(x, key) : isIn(x, key);
}

declare function $isLiteral(key): boolean;

function isInAny(x: unknown, key: unknown): boolean {
  "use noinline";
  return isIn(x, $keyOf(key));
}

function isIn(x, key): boolean {
  return $asMade(x, (it): boolean => {
    if ($kindOf(it) === $Kind.Foreign || (($kindOf(it) === $Kind.Function || $kindOf(it) === $Kind.Class) && $isGuest())) return $H.has(key, $anyOf(it));
    if (isClosedClass(it)) $leaveClosed("A class is asked what it has");
    if ($hasMember(it, "$traps")) return $hasThrough(it, key);
    if ($kindOf(it) === $Kind.Primitive && $throwsUnknown()) throw new TypeError($unknownMessage());
    check($kindOf(it) !== $Kind.Primitive);
    if ($isUntyped() && typeof key !== "string" && typeof key !== "number" && typeof key !== "symbol") return $hasKey(x, $textOf(key));
    if ($isUntyped() && $mayBeAnything(it) && $isAside(it, key)) return true;
    if ($kindOf(it) === $Kind.Object || $kindOf(it) === $Kind.Record || $kindOf(it) === $Kind.Instance) return $hasAnywhere(it, key);
    if ($kindOf(it) === $Kind.Function && $isUntyped()) return $isFoundIn(it, key);
    if (($kindOf(it) === $Kind.List || $kindOf(it) === $Kind.Typed) && (hasItem(it, key) || key === "length")) return true;
    if ($hasMember(it, "$lacks") && it.$lacks(key)) return false;
    if ($hasMember(it, "$hasAdded") && it.$hasAdded(key)) return true;
    if ($kindOf(it) === $Kind.Error && typeof key === "string" && PLACES.includes(" " + key + " ")) return true;
    if ($kindOf(it) === $Kind.Error) return key === "cause" ? $hasMember(it, "$hasCause") && (it.$hasCause || it.cause !== undefined) : key === "message" || key === "name" || (key === "stack" && !$isOpened()) || $hasAnywhere(it, key);
    if (typeof key === "number") return false;
    if ($isUntyped() && $mayBeAnything(it) && $kindOf(it) !== $Kind.Error) return $hasAsMade(it, $keyOf(key));
    if ($isLiteral(key) && key === "@@asyncIterator") return $hasMember(it, "@@asyncIterator");
    if ($kindOf(it) === $Kind.Map && typeof key !== "symbol") return OF_MAPS.includes(" " + $keyText(key) + " ") || $isInherited($keyText(key));
    if ($kindOf(it) === $Kind.Set && typeof key !== "symbol") return OF_SETS.includes(" " + $keyText(key) + " ") || $isInherited($keyText(key));
    if ($kindOf(it) === $Kind.Typed) check(typeof key !== "string" || !(key.endsWith("Base64") || key.endsWith("Hex")));
    if (!$isGuest() && $kindOf(it) !== $Kind.List && $kindOf(it) !== $Kind.Function && $kindOf(it) !== $Kind.Class && typeof key === "string" && $membersOf(it) !== "?") return $isInherited(key) || (!key.startsWith("@@") && $membersOf(it).split(" ").includes(key));
    check($kindOf(it) === $Kind.List && typeof key !== "symbol");
    return OF_LISTS.includes(" " + $keyText(key) + " ") || $isInherited($keyText(key));
  }, "Object Record Instance Function List Typed Error $lacks $hasAdded", (): boolean => (typeof key !== "string" && typeof key !== "number" && typeof key !== "symbol" ? $hasKey(x, $textOf(key)) : $isAside(x, key) || (typeof key !== "number" && $hasAsMade(x, $keyOf(key)))));
}

declare function $atomOf(name): i32;
declare function $mayBeAnything(x): boolean;

/** `key` is the name for a symbol. */
export function $hasSymbol(x, key): boolean {
  return $asMade(x, (it): boolean => {
    if ($kindOf(it) === $Kind.Primitive) throw new TypeError(!key.startsWith("@@#") && $isUntyped() ? $unknownMessage() : (typeof it === "string" ? '"' + it + '"' : $stringOf(it)) + " is not an Object.");
    if ($hasMember(it, "$traps")) return !key.startsWith("@@#") && $hasThrough(it, $symbolThrough(key));
    if ($kindOf(it) === $Kind.Function && $isUntyped()) return $isGivenAt(it, $atomOf(key));
    if ($kindOf(it) === $Kind.Error && $isOpened() && it.$more.$hasSymbol(key)) return true;
    if ($isUntyped() && $mayBeAnything(it) && $isAsideAt(it, $atomOf(key))) return true;
    return key === "@@iterator" ? $isIterable(it) : $hasMember(it, key);
  }, key === "@@iterator" ? "all" : "Function Record Error " + key, (): boolean => $isAsideAt(x, $atomOf(key)));
}

export function $assignByKey<T, S>(target: T, source: S): void {
  for (const key of source.$keys()) if (source.$hasOwn(key)) $setProperty(target, key, source.$get(key));
}

export function $copyMore(into, from, dropped: string, replaced: string, doubted: string, count: int, isFirst: boolean): void {
  if (from === undefined) return;
  let strays = from.isAstray || (from.after.size > 0 && !isFirst);
  for (const key of from.all.$keysLeft()) {
    check(!doubted.includes("\0" + key + "\0"));
    if (dropped.includes("\0" + key + "\0")) continue;
    const isReplaced = replaced.includes("\0" + key + "\0"), isNew = !isReplaced && !$has(into, key);
    if (!isReplaced) $setProperty(into, key, from.all.$own(key));
    if (isReplaced || (isNew && !$hasAdded($moreOf(into), key))) strays ||= count >= 0 || from.after.size > 0;
    else if (isNew) $place($moreOf(into), key, from.after.get(key) ?? count);
  }
  if (strays) $strays(into);
}

function $strays(x): void {
  const isThere = $has(x, "\0");
  if (!isThere) $setProperty(x, $str("\0"), undefined);
  $place($moreOf(x), "", -2);
  if (!isThere) $removeAdded($moreOf(x), "\0");
}

function assignOpenly(target: unknown, source: unknown): void {
  if (target instanceof $Record) return target.$assign(source);
  $eachProperty(source, (key, value) => void ($vague(target)[key] = value));
  if (source instanceof $Record) source.$eachSymbol((key, value) => void ($vague(target)[key] = value));
}

function assign<T, S>(target: T, source: S, kinds): void {
  if ($mentions("Proxy()") && $isDynamic(source) && $trapsOf(source) !== null) return $eachThrough(source, true, [], (key, value) => void ($vague(target)[key] = value));
  if ($mentions("Proxy()") && $isDynamic(target) && $trapsOf(target) !== null) return $eachProperty(source, (key, value) => $setThrough(target, key, value));
  if ($isOpened() ? $isDynamic(target) || $isDynamic(source) || $kindOf(source) === $Kind.Function : $isUntyped() && $isDynamic(target)) return assignOpenly(target, source);
  if ($isUntyped() && $isDynamic(source) && typeof source === "function") return $eachGivenTo(source, (key, value) => void ($vague(target)[key] = value));
  $asMade(target, to => {
    $asMade(source, from => {
      if ($kindOf(from) === $Kind.Foreign) return $eachProperty(from, (key, value) => void (to[key] = value));
      const keys = $orderOf(from);
      if ($kindOf(to) === $Kind.Record) return $assignAll(to, from);
      if (keys === undefined) $assignAll(to, from);
      else for (let i = $firstKey(keys); i < keys.length; i++) $assignAll(to, from, keys.charCodeAt(i));
      if ($moreOf(from) !== undefined) $copyMore(to, $moreOf(from), "", "", "", -1, false);
    });
  }, kinds);
}

export function $$assignEach<T, S>(target: T, sources: S): T {
  for (const source of sources) Object.assign(target, source);
  return target;
}

class Copied {
  constructor(readonly original: unknown) {}
}

class CopyOf<T> extends Copied {
  copy: T | Empty = EMPTY;
}

class Span {
  constructor(readonly end: number) {}
}

class SpanOf<T> extends Span {
  copy: T | Empty = EMPTY;
}

class Cloner {
  private readonly met = new Map<u32, Copied[]>();
  private readonly spans = new Map<number, Span>();
  private level: int = 0;

  /** It traps on what leads back to itself. */
  private once<T>(it: T): T {
    if ($isUntyped()) check($sideOf(it) === null);
    const hash = identityHash(it), known = this.met.get(hash)?.find(other => isSameWord(other.original, $identityOf(it)));
    if (known !== undefined) return (known as CopyOf<T>).copy as T;
    const note = new CopyOf<T>($identityOf(it));
    if (!this.met.has(hash)) this.met.set(hash, []);
    this.met.get(hash)!.push(note);
    $nested(this.level++, 39990);
    const made: T = this.anew(it);
    this.level--;
    note.copy = made;
    return made;
  }

  private made<T>(it: T): T {
    if (typeof it === "symbol" && !$isGuest()) $goesBeyondTypes("A symbol has no copy");
    if ($kindOf(it) === $Kind.Primitive && typeof it !== "symbol") return it;
    if ($kindOf(it) === $Kind.Primitive) return $isGuest() ? ($global("structuredClone")(it) as T) : it;
    if ($kindOf(it) === $Kind.Foreign) return $global("structuredClone")(it) as T;
    return $isObject<T>() ? this.once(it) : this.anew(it);
  }

  private items<T>(it: T): T {
    if ("$laidIn" in it && ($mentions("buffer") || $mentions("ArrayBuffer") || $fits<Lasting<Uint8Array>>(it.$items)) && it.$liesIn !== null) return it.$clonedBy(whole => this.copy(whole));
    if ("$laidIn" in it && $mentions("byteOffset")) check(it.byteOffset === 0);
    if (it.length === 0) return it.slice();
    const from = Number($typedAddress("$items" in it ? it.$items : it.subarray(), 0)), end = from + ("$items" in it ? it.byteLength : $byteLength(it)), known = this.spans.get(from);
    if (known !== undefined) return check(known.end === end && !$isObject<T>()), (known as SpanOf<T>).copy as T;
    const note = new SpanOf<T>(end), made: T = it.slice();
    note.copy = made;
    this.spans.set(from, note);
    return made;
  }

  /** The copies of what shares elements would have to share them. */
  mustBeApart(): void {
    let end: number = 0;
    for (const from of [...this.spans.keys()].sort((a, b) => a - b)) check(from >= end), (end = this.spans.get(from)!.end);
  }

  private anew<T>(it: T): T {
    stackGuard();
    if ($kindOf(it) === $Kind.List) return $mustNotBeSunk($kindOfItems(it), -1), it.map(item => this.copy(item));
    if ($kindOf(it) === $Kind.Object) return $remade(it, value => this.copy(value));
    if ($kindOf(it) === $Kind.Record) return it.$mapped(value => this.copy(value));
    if ($kindOf(it) === $Kind.Typed) return check($classNameOf(it) !== "Buffer"), this.items(it);
    if ($kindOf(it) === $Kind.Set) return new Set([...it].map(item => this.copy(item)));
    if ($kindOf(it) === $Kind.Map) return it.$mapped(key => this.copy(key), value => this.copy(value));
    if ($hasMember(it, "$cloned")) return it.$cloned();
    $goesBeyondTypes("Its copy is of another kind");
    return it;
  }

  copy<T>(x: T): T {
    return $asMade(x, (it): T => {
      const made = this.made(it);
      return made;
    });
  }
}

export function $mustLack(options, name): void {
  if ($isDynamic(options)) check(options == null || !options[name]);
  else if (options != null && name in options) $refuse("This option is not supported");
}

export function structuredClone<T>(x: T, options?) {
  if ($isUntyped() && $mentions("structuredClone") && ($mayBeAnything(x) || $hasMember(x, "$shape") || $kindOf(x) === $Kind.Error || $kindOf(x) === $Kind.Function)) return $clonedOpenly(x, options);
  if (options !== undefined) $leaveUntyped("These options are there for programs without types");
  const cloner = new Cloner(), made = cloner.copy(x);
  cloner.mustBeApart();
  return made;
}

function keysOf<T>(x: T): string[] {
  if (!$isDynamic(x) && $kindOf(x) === $Kind.Record) return x.$keys();
  if ($mentions("Proxy()") && $isDynamic(x) && $trapsOf(x) !== null) return $keysThrough(x);
  if ($isUntyped() && $isDynamic(x) && x instanceof $Record) return x.$keys();
  const all: string[] = [];
  $eachProperty(x, key => void all.push(key));
  return all;
}

class Names implements Value {
  private at: int = -1;
  constructor(private readonly all: string[]) {}

  $next(): boolean {
    return ++this.at < this.all.length;
  }

  $cur(): string {
    return this.all[this.at];
  }
}

class NamesLeft implements Value {
  private at: int = -1;
  constructor(private readonly all: string[]) {}

  $nextIn<T>(x: T): boolean {
    while (++this.at < this.all.length) if ($has(x, this.all[this.at])) return true;
    return false;
  }

  $cur(): string {
    return this.all[this.at];
  }
}

class Places implements Value {
  private at: int = -1;
  constructor(private readonly end: int) {}

  $nextIn<T>(x: T[]): boolean {
    return ++this.at < this.end && this.at < x.length;
  }

  $cur(): string {
    return $str(this.at);
  }
}

function mustInheritNoKeys<T>(x: T): void {
  $asMade(x, it => check($kindOf(it) === $Kind.OfLibrary ? isOfLanguage(it) : $kindOf(it) !== $Kind.Typed || $classNameOf(it) !== "Buffer"));
}

function* keysLeftIn(x: unknown): Generator<string> {
  mustInheritNoKeys(x);
  if (x instanceof $Record) for (const key of x.$keysLeft()) yield key;
  else for (const key of keysOf(x)) if ($has(x, key)) yield key;
  if ($isUntyped()) for (const key of new Set<string>($keysAbove(x))) if (!$has(x, key)) yield key;
}

export function $keysIn<T>(x: T) {
  if ($isUntyped() && $isDynamic(x)) return $mentions("Proxy()") && $trapsOf(x) !== null ? $keysLeftThrough(x) : keysLeftIn(x);
  if ($kindOf(x) === $Kind.Record) return x.$keysLeft();
  if ($isGuest() && $isDynamic(x)) return new $KeysInByJs(x);
  mustInheritNoKeys(x);
  if (!$isGuest() && !$isUntyped() && !$isDynamic(x) && $kindOf(x) === $Kind.List && !$hasMember(x, "$items") && !$tellsHoles(x)) return $mustTellHoles(x), $mustNotBeSunk($kindOfItems(x), -1), new Places(x.length);
  if (!$isGuest() && ($isDynamic(x) || $kindOf(x) === $Kind.List || (($kindOf(x) === $Kind.Object || $kindOf(x) === $Kind.Instance) && $mentions("%deletes")))) return new NamesLeft(keysOf(x));
  return new Names(keysOf(x));
}

class Heirs {}

export const $$heirs = new Heirs();

export abstract class Object$more {
  static $call<T extends Copy>(x?: T) {
    if (!$isDynamic(x) && $kindOf(x) === $Kind.Primitive && x != null) $refuse("Nothing wraps a primitive value");
    if ($isUntyped() && $mentions("%wraps") && $isDynamic(x)) return $$wrapped(x);
    if (!$hasNoTypes() && !$isGuest() && $isDynamic(x) && x != null && typeof x !== "object" && typeof x !== "function") $goesBeyondTypes("a primitive value is wrapped");
    check(x == null || typeof x === "object" || typeof x === "function");
    return x ?? new $Record<unknown>();
  }

  static keys(x): string[] {
    check(x != null);
    return keysOf(x);
  }

  static getOwnPropertyNames<T>(x: T): string[] {
    if ($kindOf(x) !== $Kind.Record && $kindOf(x) !== $Kind.Object && $kindOf(x) !== $Kind.Instance) $refuse("This has names that are not known");
    return keysOf(x);
  }

  static values<T>(x: T): $ValueOf<T>[] {
    if (x == null) throw new TypeError("Object.values requires that input parameter not be null or undefined");
    const all: $ValueOf<T>[] = [];
    $eachProperty(x, (key, value) => void all.push(value));
    return all;
  }

  static entries<T>(x: T): [string, $ValueOf<T>][] {
    if (x == null) throw new TypeError("Object.entries requires that input parameter not be null or undefined");
    const all: [string, $ValueOf<T>][] = [];
    $eachProperty(x, (key, value) => void all.push([key, value]));
    return all;
  }

  static fromEntries<E>(entries: Each<E>): $Record<E[1]> {
    const made = new $Record<E[1]>();
    for (const e of entries) {
      $mustBeEntry(e, "Object.fromEntries requires the first iterable parameter yields objects");
      $hasMember(made, "$shape") ? made.$define($keyOf(e[0]), e[1]) : made.$set(e[0], e[1]);
    }
    return made;
  }

  static groupBy<T, K>(items: Each<T>, keyOf: (x: $AsKept<T>, i: int) => K): $Record<$Placed<T[]>> {
    const made = new $Record<$Placed<T[]>>();
    made.$isBare = true;
    let i = 0;
    for (const item of items) {
      const x = $asKept(item), key = keyOf(x, i++);
      if (!made.$hasOwn(key)) {
        const group: $Placed<T[]> = [];
        made.$set(key, group);
      }
      (made.$get(key) as $Placed<T[]>).push(x);
    }
    return made;
  }

  static create<V>(from: null | Heirs): $Record<V> {
    const made = new $Record<V>();
    made.$isBare = true;
    made.$isHeir = from !== null;
    return made;
  }

  static assign<T, A>(target: T, ...sources: A): T {
    if (target == null) throw new TypeError("Object.assign requires that input parameter not be null or undefined");
    for (const source of sources) assign(target, source, "all");
    return target;
  }

  static $assignToNew<T, A>(target: T, ...sources: A): T {
    for (const source of sources) assign(target, source, "new");
    return target;
  }

  /** `isMark`: it is only noted that changes have to be asked for. */
  static freeze<T extends Copy>(x: T, isMark: boolean = false): T {
    $asMade(x, it => {
      if (isClosedClass(it) || ($hasMember(it, "f") && $classNameOf(it) === "$Held" && isClosedClass(it.f))) $leaveClosed("A class is frozen");
      if ($kindOf(it) === $Kind.Primitive) return;
      if ($hasMember(it, "$traps")) return $levelThrough(it, true);
      if ($isUntyped() && $kindOf(it) === $Kind.Typed) {
        if (it.length > 0) throw new TypeError("Attempting to store non-configurable property on a typed array at index: 0");
        return $freezeAside(it);
      }
      $freeze(it);
      if ($isUntyped() && $mayBeAnything(it) && !isMark && ($sideOf(it) !== null || $kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set || $kindOf(it) === $Kind.OfLibrary)) $freezeAside(it);
    });
    return x;
  }

  static isFrozen<T>(x: T): boolean {
    return $asMade(x, (it): boolean => {
      if ($kindOf(it) === $Kind.Primitive || $classNameOf(it) === "$Strings") return true;
      check(!$mentions("raw") || $isUntyped() || $kindOf(it) !== $Kind.List);
      if ($hasMember(it, "$traps")) return $isLevelThrough(it, true);
      if ($kindOf(it) === $Kind.Record) return it.$isFrozen;
      if ($kindOf(it) === $Kind.Error && $isOpened()) return it.$more.$isFrozen;
      if ($kindOf(it) === $Kind.Function && $isUntyped()) return $propertiesOf(it).$isFrozen;
      if ($isUntyped() && ($kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set || $kindOf(it) === $Kind.OfLibrary)) return $sideOf(it)?.$isFrozen === true;
      if ($kindOf(it) === $Kind.Typed && !$isGuest()) return $isUntyped() && it.length === 0 && $sideOf(it)?.$isFrozen === true;
      if ($mentions("%seals") && $kindOf(it) === $Kind.List && $mayBeAnything(it) && $isAsGoodAsFrozen(it)) return true;
      if (!$isGuest() && !$isTuple(it) && ($kindOf(it) === $Kind.List || $kindOf(it) === $Kind.Instance || $kindOf(it) === $Kind.Error)) return $isMarkedFrozen(it) === true;
      if ($kindOf(it) !== $Kind.Object) check(false);
      const keys = $orderOf(it);
      return keys !== undefined && $firstKey(keys) === 1;
    });
  }

  static hasOwn<T, K>(x: T, key: K): boolean {
    return $has(x, key);
  }

  static is<A, B>(a: A, b: B): boolean {
    if (typeof a === "number") return typeof b === "number" && (a === b ? a !== 0 || 1 / a === 1 / b : a !== a && b !== b);
    return a === b;
  }
}

export abstract class Boolean {
  static $call<T>(x: T): boolean {
    return x ? true : false;
  }
}

/** `list[key]`, where the key is the text of an index */
export function $itemByName<T>(list: T, key: string, names: string) {
  const i = $toNumber(key), isPlace = i >>> 0 === i && $str(i) === key;
  if (!isPlace) check(names !== ""), $mustNotBeSunk($kindOfItems(list), i), $mustNotBeAmong(key, names);
  return isPlace && i < list.length ? list[i >>> 0] : undefined;
}
