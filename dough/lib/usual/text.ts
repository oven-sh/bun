const joining: unknown[] = [];

/** A list that is met inside itself stands for nothing. */
export function $onceInside(list: unknown, text: () => string): string {
  if (joining.some(it => isSameWord(it, list))) return "";
  $nested(joining.length, 4360);
  joining.push(list);
  try {
    return text();
  } finally {
    joining.pop();
  }
}

function joined<T>(a: T, separator: string): string {
  if ($isObject<T>() && $kindOf(a) === $Kind.List && !$isPartOf<$ItemOf<T>, string | number | boolean | null | undefined>()) return $onceInside($identityOf(a), () => itemsJoined(a, separator));
  return itemsJoined(a, separator);
}

export function $joinedOnce(list, separator): string {
  return joined(list, separator === undefined ? "," : $textOf(separator));
}

function itemsJoined<T>(a: T, separator: string): string {
  const out = new TextBuilder();
  let isFirst = true, widest = "";
  for (const item of a) {
    if (!isFirst) out.add(separator), (widest = $widerOf(widest, separator));
    isFirst = false;
    if (item === undefined || item === null) continue;
    const text = $textOf(item);
    out.add(text);
    widest = $widerOf(widest, text);
  }
  return $asWideAs(out.finish(), widest);
}

export function $unknownText(): string {
  "use noinline";
  check(false);
  return "";
}

const TAGGED =
  " WeakMap WeakSet WeakRef FinalizationRegistry ArrayBuffer SharedArrayBuffer DataView AsyncGenerator TextEncoder TextDecoder Date RegExp URL URLSearchParams Stats Dirent EventTarget " +
  "AbortController AbortSignal Event CustomEvent MessageEvent ErrorEvent CloseEvent Blob Headers Request Response FormData DisposableStack AsyncDisposableStack ";
const OF_INTL = " NumberFormat DateTimeFormat Collator PluralRules ListFormat RelativeTimeFormat Segmenter DisplayNames ";

declare function $mayBeAnything(x): boolean;

function tagged<T>(it: T): string {
  if ($isPromise(it)) return "[object Promise]";
  if ($kindOf(it) === $Kind.OfLibrary && OF_INTL.includes(" " + $classNameOf(it).replace("$$", "") + " ")) return "[object Intl." + $classNameOf(it).replace("$$", "") + "]";
  if ($mentions("%iterators") && $hasMember(it, "$site")) return "[object " + $tagOfSite(it.$site, $classNameOf(it)) + "]";
  check($kindOf(it) !== $Kind.OfLibrary || ($hasMember(it, "$staysOpen") ? !it.$staysOpen && !$mayBeHelper() : TAGGED.includes(" " + $classNameOf(it).replace("$Global", "") + " ")));
  return "[object " + ($isUntyped() && $mayBeAnything(it) ? $kindCalled(it) : $nameOfClass(it)) + "]";
}

/** A symbol would do for a key. */
function textFrom<T>(primitive: T): string {
  check(typeof primitive !== "symbol");
  return $textOf(primitive);
}

function textOfMade<T>(it: T): string {
  if ($kindOf(it) === $Kind.Foreign) return $textOfAny(it);
  if (typeof it === "symbol") throw new TypeError("Cannot convert a symbol to a string");
  if (typeof it === "bigint" && "low64" in it) return it.toString();
  if ($kindOf(it) === $Kind.Primitive) return $str(it);
  if ($hasMember(it, "$shape")) return textFrom($primitiveFor(it, "string"));
  if ($isUntyped() && $methodAside(it, "@@toPrimitive") !== undefined) return textFrom($plainly($call1($methodAside(it, "@@toPrimitive"), it, "string")));
  if ($isUntyped() && $methodAside(it, "toString") !== undefined) return textFrom($plainly($call0($methodAside(it, "toString"), it)));
  if ($isUntyped() && $kindOf(it) === $Kind.List && $methodAside(it, "join") !== undefined) return textFrom($plainly($call0($methodAside(it, "join"), it)));
  if ($kindOf(it) === $Kind.Typed && $classNameOf(it) === "Buffer") return it.toString();
  if ($kindOf(it) === $Kind.List || $kindOf(it) === $Kind.Typed) return stackGuard(), joined(it, ",");
  if ($kindOf(it) === $Kind.Function && $isUntyped()) return textFrom($primitiveOfHeld(it, "string"));
  if (($kindOf(it) === $Kind.Function || $kindOf(it) === $Kind.Class) && !$isGuest()) return $textBehind(typeof it === "function" ? it : it.f);
  if ($kindOf(it) === $Kind.Function || $kindOf(it) === $Kind.Class) return $unknownText();
  if ($hasMember(it, "@@toPrimitive")) return textFrom($plainly(it[Symbol.toPrimitive]("string")));
  if ($kindOf(it) === $Kind.Record) {
    if ($methodIn(it, "toString") !== undefined) return textFrom($plainly($methodIn(it, "toString").call(it)));
    check($hasMember(it, "$shape") ? typeof it.$get("toString") === "function" : !it.$isBare && !it.$hasOwn("toString"));
    return $hasMember(it, "@@toStringTag") ? "[object " + it[Symbol.toStringTag] + "]" : "[object Object]";
  }
  if ($hasMember(it, "toString")) return textFrom($plainly(it.toString()));
  if ($isUntyped() && typeof $tagAside(it) === "string") return "[object " + $textOf($tagAside(it)) + "]";
  if ($hasMember(it, "@@toStringTag")) return "[object " + it[Symbol.toStringTag] + "]";
  return $kindOf(it) === $Kind.Object || $kindOf(it) === $Kind.Instance ? "[object Object]" : tagged(it);
}

/** `ToString` */
export function $textOf<T>(x: T): string {
  return $asMade(x, (it): string => textOfMade(it));
}

export function $keyOnce(x: unknown): unknown {
  return typeof x === "string" || typeof x === "number" || typeof x === "symbol" ? x : $isUntyped() ? $keyOf(x) : $textOf(x);
}

export function $stringOf<T>(x: T): string {
  return typeof x === "symbol" ? (x.toString() as string) : $textOf(x);
}

export function $textToOrder<T>(x: T): string {
  return $textOf(x);
}

export function $joinedBy<T>(a: T, separator: string): string {
  return joined(a, separator);
}

/** `Object.prototype.toString.call(x)` */
export function $$tagOf<T>(x: T): string {
  return $asMade(x, (it): string => {
    if ($kindOf(it) === $Kind.Foreign) return $global("Object").prototype.toString.call(it) as string;
    if (it === null || it === undefined) return it === null ? "[object Null]" : "[object Undefined]";
    if ($hasMember(it, "$traps")) return $tagThrough(it);
    if ($hasMember(it, "$shape")) return "[object " + it.$tag() + "]";
    if ($isUntyped() && typeof $tagAside(it) === "string") return "[object " + $textOf($tagAside(it)) + "]";
    if ($hasMember(it, "@@toStringTag")) return "[object " + it[Symbol.toStringTag] + "]";
    if ($kindOf(it) === $Kind.Function && $isUntyped()) return $tagOfHeld(it);
    if ($kindOf(it) === $Kind.Function) return "[object " + $kindOfFunction($kindAndName(typeof it === "function" ? it : it.f)).replace("class", "Function") + "]";
    if ($kindOf(it) === $Kind.Error && $isOpened() && typeof it.$more.$getFor(Symbol.toStringTag, it) === "string") return "[object " + it.$more.$getFor(Symbol.toStringTag, it) + "]";
    if ($kindOf(it) === $Kind.Error && $isUntyped() && typeof $methodAside(it, "@@toStringTag") === "string") return "[object " + $methodAside(it, "@@toStringTag") + "]";
    if ($kindOf(it) === $Kind.Class || $kindOf(it) === $Kind.Error) return $kindOf(it) === $Kind.Error ? "[object Error]" : "[object Function]";
    if (typeof it === "bigint" || typeof it === "symbol") return typeof it === "bigint" ? "[object BigInt]" : "[object Symbol]";
    if ($classNameOf(it) === "Buffer") return "[object Uint8Array]";
    return $kindOf(it) === $Kind.Instance ? "[object Object]" : tagged(it);
  });
}

export function $kindOfFunction(about: string): string {
  return about.slice(0, about.indexOf(" "));
}

/** `x.constructor.name` */
export function $nameOfMaker<T>(x: T): string {
  $asMade(x, it => check($kindOf(it) !== $Kind.OfLibrary || !($hasMember(it, "$next") || $classNameOf(it) === "AsyncGenerator")));
  return $nameOfClass(x);
}

export function $nameOfClass<T>(x: T): string {
  return $asMade(x, (it): string => {
    if ($kindOf(it) === $Kind.Foreign) return $anyOf(it).constructor.name as string;
    if ($isUntyped() && $sideOf(it) !== null && $kindOf(it) !== $Kind.Instance) return $beyond(it, "constructor").name as string;
    if ($kindOf(it) === $Kind.Record && $hasMember(it, "$shape")) return it.$get("constructor").name as string;
    if ($kindOf(it) === $Kind.Error && $isOpened()) return it.$more.$get("constructor").name as string;
    return nameOfKind(it);
  });
}

function nameOfKind<T>(it: T): string {
  if ($kindOf(it) === $Kind.Object || $kindOf(it) === $Kind.Record) return "Object";
  if ($kindOf(it) === $Kind.Function && $isUntyped()) return $givenTo(it, "constructor").name as string;
  if ($kindOf(it) === $Kind.Function && !$mentions("*") && !$mentions("sends") && !$mentions("async")) return "Function";
  if ($kindOf(it) === $Kind.Function) return $kindAndName(typeof it === "function" ? it : it.f).split(" ")[0].replace("class", "Function");
  if ($kindOf(it) === $Kind.Class) return "Function";
  if ($kindOf(it) === $Kind.List) return "Array";
  if (typeof it === "string") return "String";
  if (typeof it === "number") return "Number";
  if (typeof it === "boolean") return "Boolean";
  if (typeof it === "bigint") return "BigInt";
  if ($hasMember(it, "$isNameless")) return it instanceof TypeError ? "TypeError" : it instanceof RangeError ? "RangeError" : "Error";
  if ($hasMember(it, "$calledAs")) return it.$calledAs();
  if ($classNameOf(it) === "$GlobalRegExp") return "RegExp";
  if ($kindOf(it) === $Kind.OfLibrary && ($classNameOf(it) === "File" || $classNameOf(it) === "BunFile")) return "Blob";
  check($classNameOf(it) !== "" && !$classNameOf(it).startsWith("$"));
  return $classNameOf(it);
}

/** NaN is no integer. */
export function $unlessMinusZero(x: number): number {
  "use inline";
  return x === 0 && 1 / x < 0 ? NaN : x;
}

/** A function of the type `To` */
export function $passingOn<From, To>(f: From): To {
  return (...args) => f(...args);
}

export function $hasNoKeys(s: string): void {
  check(s === "");
}

declare function $byClosure(f, self, ...args);

/** `A`: the type arguments, if they are written. `N`: the name of the member. */
export function $direct0<R, A, N>(f, self): R {
  return $byClosure(f, self);
}

export function $direct1<R, A, N>(f, self, a): R {
  return $byClosure(f, self, a);
}

export function $direct2<R, A, N>(f, self, a, b): R {
  return $byClosure(f, self, a, b);
}

export function $direct3<R, A, N>(f, self, a, b, c): R {
  return $byClosure(f, self, a, b, c);
}

export function $direct4<R, A, N>(f, self, a, b, c, d): R {
  return $byClosure(f, self, a, b, c, d);
}

declare function $trapIfCut(f): void;

export function $mustGetAll(f): void {
  $trapIfCut(f);
}

/** Its kind, a space and its name */
export declare function $nameOfFunction(f, isForFace?, isSure?): string;

export declare function $textOfFunction(f): string;

export function $textBehind(f): string {
  return $textOfFunction(f);
}

export function $partOfText(all: string, from: number, to: number): string {
  return all.slice(from, to);
}

export function $kindAndName(f): string {
  return $nameOfFunction(f);
}

export function $lengthOrGuessAndName(f): string {
  return $nameOfFunction(f, true);
}

export function $lengthAndName(f): string {
  return $nameOfFunction(f, true, true);
}

export function $asBound(about: string, given: number): string {
  const at = about.indexOf(" ") + 1, length = Number.parseInt(about);
  if ($isGuest()) return (Number.isNaN(length) ? about.slice(0, at) : Math.max(length - given, 0) + " ") + "\x03" + about.slice(about.startsWith("\x04", at) ? about.lastIndexOf(".") + 1 || at + 1 : at);
  return (Number.isNaN(length) ? about.slice(0, at) : Math.max(length - given, 0) + about.slice(String(length).length, at)) + "bound " + about.slice(at);
}

export function $lengthIn(f): number {
  return Number.parseInt($lengthAndName(f));
}

/** What kind of function it is, and its name */
export function $titleOf(f): string {
  return $byKey(markedTitle(f));
}

/** See `BY_KEY` in the compiler. */
export function $byKey(marked: string): string {
  if (!$mentions("%by key")) return marked;
  check(!marked.endsWith("\x02?"));
  return marked.replace("\x02=", "");
}

function markedTitle(f): string {
  const all = $kindAndName(f), given = $mentions("%$$renamed") ? $givenName(f) : undefined;
  return given === undefined ? all : all.slice(0, all.indexOf(" ") + 1) + given;
}

export function $titleOfMade(it): string {
  return $asMade(it, (held): string => $titleOf(typeof held === "function" ? held : held.f));
}

export function $nameOfMade(it): string {
  return $asMade(it, (held): string => $nameIn(typeof held === "function" ? held : held.f));
}

export function $kindAndNameOfMade(it): string {
  return $asMade(it, (held): string => $kindAndName(typeof held === "function" ? held : held.f));
}

export function $markedName(f): string {
  const all = markedTitle(f);
  return all.slice(all.indexOf(" ") + 1);
}

export function $nameIn(f): string {
  return $byKey($markedName(f));
}

export function $boundTo<From, To, First>(f: From, self: unknown, first: Own<First>): To {
  if ($isUntyped() && $isDynamic(f)) return (...args) => $callAll(f, self, [...first, ...args]);
  return (...args) => f.call(self, ...first, ...args);
}

export function $bound<F>(f: F): F {
  return $passingOn<F, F>(f);
}

/** What a tag gets first */
export class $Strings {
  private face: unknown = undefined;
  readonly $items: $Shared<string[]>;
  readonly raw: $Shared<string[]>;

  constructor(cooked: Own<string[]>, raw: Own<string[]>) {
    this.$items = cooked;
    this.raw = raw;
  }

  $face(): unknown {
    return (this.face ??= $stringsForJs(this.$items, this.raw));
  }
}

export function $$strings(cooked: Own<string[]>, raw: Own<string[]>): $Strings {
  return new $Strings(cooked, raw);
}

function callString(x): string {
  return String(x);
}

export function $asString<T>(): (x: T) => string {
  return callString;
}

function callNumber(x): number {
  return Number(x);
}

export function $asNumber<T>(): (x: T) => number {
  return callNumber;
}

function callBoolean(x): boolean {
  return Boolean(x);
}

export function $asBoolean<T>(): (x: T) => boolean {
  return callBoolean;
}

function callBigInt(x): bigint {
  return BigInt(x);
}

export function $asBigInt<T>(): (x: T) => bigint {
  return callBigInt;
}
