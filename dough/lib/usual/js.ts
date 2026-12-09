// For guests: what JavaScript is asked
import { $addressHash, $asWord, $hashOfKey } from "../primitives.ts";

/** Only to be compared. JavaScript does not get it. */
export function $identityOf<T>(x: T): unknown {
  return $asWord(x);
}

export function $anyOf(x: unknown): unknown {
  return x;
}

export function $knownBy(x: unknown): unknown {
  return x;
}

export function $wordOfAny(x: unknown): u64 {
  return typeof x === "bigint" ? $H.wordOf(x) : u64($hashOfKey(x));
}

export function $keysByJs(x: unknown): string[] {
  return x == null ? [] : $in<string[]>($global("Object").keys(x), "keys", 0);
}

export class $KeysInByJs implements Value {
  private readonly all: unknown;
  private key: unknown | Empty = EMPTY;

  constructor(x: unknown) {
    this.all = $H.enumerate(x);
  }

  $next(): boolean {
    return (this.key = $H.nextKey(this.all)) !== EMPTY;
  }

  $cur(): string {
    return this.key as string;
  }
}

export function $jsonByJs(x: unknown, replacer: unknown, gap: string): string | undefined {
  return $global("JSON").stringify(x, replacer, gap) as string | undefined;
}

function named(all: string): unknown {
  check(all.startsWith("Function "));
  return $H.newFunctionOf("", all.slice(9), 0, (self, args, newTarget) => {
    "use door";
    $closed("This only stands for a function");
  });
}

class Copier {
  private readonly open: unknown[] = [];
  private readonly copies: JSObject[] = [];

  constructor(private readonly isForJson: boolean) {}

  private fill<T>(it: T, into: JSObject): void {
    if (!this.isForJson) $mustBeDense(it);
    if ($kindOf(it) === $Kind.List) for (const item of it) $H.append(into, this.copy(item));
    else if ($kindOf(it) === $Kind.Set) for (const key of it) $H.enter(into, this.copy(key), undefined);
    else if ($kindOf(it) === $Kind.Map) for (const [key, value] of it) $H.enter(into, this.copy(key), this.copy(value));
    else $eachProperty(it, (key, value) => $H.defineAt(into, key, this.copy(value)));
  }

  private blank<T>(it: T): JSObject {
    if ($kindOf(it) === $Kind.List) return $H.newList();
    if ($kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set) return $H.newTable($kindOf(it) === $Kind.Map);
    return $kindOf(it) === $Kind.Record && it.$isBare ? ($global("Object").create(null) as JSObject) : $H.newObject();
  }

  private made<T>(it: T): unknown {
    if ($kindOf(it) === $Kind.Function) return this.isForJson ? it : named($nameOfFunction(it));
    if ($kindOf(it) === $Kind.Typed) return $copied(it.subarray(0));
    if ($kindOf(it) === $Kind.Primitive || $kindOf(it) === $Kind.Foreign || $kindOf(it) === $Kind.Instance || $kindOf(it) === $Kind.OfLibrary) return it;
    const face = $seenAs(it);
    if (face !== EMPTY) return face;
    stackGuard();
    const into = this.blank(it);
    if (!$isObject<T>()) return this.fill(it, into), into;
    const at = this.open.findIndex(other => isSameWord(other, $identityOf(it)));
    if (at >= 0) return this.copies[at];
    this.open.push($identityOf(it));
    this.copies.push(into);
    this.fill(it, into);
    this.open.pop();
    this.copies.pop();
    return into;
  }

  copy<T>(x: T): unknown {
    return $asMade(x, (it): unknown => this.made(it));
  }
}

/** For what only looks at it */
export function $jsCopy<T>(x: T, isForJson: boolean): unknown {
  if ($kindOf(x) === $Kind.Primitive || $isDynamic(x)) return x;
  return new Copier(isForJson).copy(x);
}

export function $verbatim(text: string): unknown {
  return named(text.slice(1, -1).replace(":", "") + (text.includes(":") ? "" : " "));
}

export function $toldTo<A>(of: unknown, f: unknown, ...args: A): unknown {
  const list = $H.newList();
  for (const a of args) $H.append(list, $jsCopy(a, false));
  return $H.apply(f, of, list, 0);
}

export function $inRecord<V>(v: unknown, what: string, how: u8): $Record<V> {
  const o = $mustBeOrdinary(v, what, "an object"), made = new $Record<V>();
  for (const key of $keysByJs(o)) made.$set(key, $in<V>($H.getAt(o, key, 0), what, how));
  made.$isBare = $global("Object").getPrototypeOf(o) === null;
  if (how !== 0) $treat(o, how, false, what);
  return made;
}

/** The units for those of its keys that are among `names` */
export function $orderIn(o: unknown, names: string, codes: string, isAll: boolean): string {
  const all = names.split("\0"), entries = $H.entriesOf(o);
  let keys: string = "";
  for (let i = 0; i < $H.countIn(entries); i += 2) {
    const key = $in<string>($item(entries, i, ""), "");
    keys += all.includes(key) ? codes[all.indexOf(key)] : isAll ? $refused(o, "This object", "without '" + key + "'") : "";
  }
  return keys;
}

export function $freezeCell<T>(cell: T): void {
  Object.freeze(cell);
}

export function $isFrozenCell<T>(cell: T): boolean {
  return Object.isFrozen(cell);
}

export function $fresh<T>(v: unknown): T {
  return $in<T>(v, "This value", 0);
}

export abstract class JSON$js {
  static parse$1<T = unknown>(text): T {
    return $fresh<T>($global("JSON").parse(text));
  }
}

export function $regexp(source: string, flags: string): unknown {
  return new ($global("RegExp"))(source, flags);
}

export { $regexp as $globalRegexp };

export abstract class String$js {
  toLowerCase(): string {
    return asciiLower(this) ?? ($anyOf(this).toLowerCase() as string);
  }

  toUpperCase(): string {
    return asciiUpper(this) ?? ($anyOf(this).toUpperCase() as string);
  }

  localeCompare$1(other: string): number {
    return $anyOf(this).localeCompare(other) as number;
  }
}

export function $settleByJs<T>(p: Promise<T>, value: unknown): void {
  if (p.$isKnownAs(value)) return p.$follow(p);
  if ($H.isPlainPromise(value)) return p.$follow($promiseOf<T>(value, "what has been awaited"));
  let then: unknown;
  try {
    then = (typeof value === "object" && value !== null) || typeof value === "function" ? value.then : undefined;
  } catch (e) {
    return p.$fail(e);
  }
  if (typeof then === "function") p.$adopt(value, then);
  else p.$accept(value as T);
}

export function $isPlainPromise(value: unknown): boolean {
  return $H.isPlainPromise(value);
}

export function $isThenable(value: unknown): boolean {
  return ((typeof value === "object" && value !== null) || typeof value === "function") && typeof value.then === "function";
}

export function $promiseByJs<T>(value: unknown): Promise<T> {
  if ($H.isOfPromise(value)) return $promiseOf<T>(value, "what has been awaited");
  const p = new Promise<T>();
  $settleByJs(p, value);
  return p;
}

export function $allRejected(reasons: unknown[]): unknown {
  return $H.allRejected($copied(reasons));
}

export function $madeFor(newTarget: JSObject | undefined): unknown {
  if (newTarget === undefined) throw new TypeError("Cannot call a class constructor without |new|");
  return $global("Object").create($anyOf(newTarget).prototype);
}

export function structuredClone(x: unknown, options?: unknown): unknown {
  return $global("structuredClone")(x, options);
}

export function $freezeByJs(x: unknown): void {
  $global("Object").freeze(x);
}

export function $removeByJs(x: unknown, key: unknown): boolean {
  check($$isObject(x) && $global("Reflect").deleteProperty(x, key) === true);
  return true;
}

export function $restOfAny<A>(x: unknown, ...keys: A): unknown {
  const rest = $H.newObject(), but = $H.newList();
  for (const key of keys) $H.append(but, key);
  $H.copyInto(rest, x, but);
  return rest;
}

export function $newObject(): unknown {
  return $H.newObject();
}

export function $spreadInto<T>(into: unknown, from: T): void {
  if ($isDynamic(from)) $H.copyInto(into as JSObject, from, undefined);
  else $eachProperty(from, (key, value) => $H.defineAt(into as JSObject, key, value));
}

export function $assignInto<T>(into: unknown, from: T): void {
  if ($isDynamic(from)) $global("Object").assign(into, from);
  else $spreadInto(into, from);
}

export function $keyOfJs<K>(key: K, why: string): string {
  if (typeof key === "symbol") $closed(why);
  return $textOf(key);
}

/** What `maker` would go through */
export function $listToCopy(given: unknown, maker: string): unknown {
  if (typeof given === "string" || ((typeof given === "object" || typeof given === "function") && given !== null && $H.hasItems(given))) return given;
  return maker === "Array" ? $global("Array").from(given) : given == null ? $H.newList() : new ($global("globalThis")[maker])(given);
}

export function $listToApply(given: unknown): unknown {
  return $global("Array").of.apply(undefined, given);
}

export function $outRecord<V extends Copy>(all: $Record<V>): unknown {
  const made = all.$isBare ? $global("Object").create(null) : $newObject();
  all.$each((key, value) => $H.defineAt(made as JSObject, key, value));
  return made;
}

export function $stringsForJs(cooked: string[], raw: string[]): unknown {
  const all = $global("Object"), about = $newObject();
  about.value = all.freeze($copied(raw));
  return all.freeze(all.defineProperty($copied(cooked), "raw", about));
}

/** What it would get from there on cannot cross. */
export function $mustLeaveAlone(f: unknown, count: u8): void {
  $mustTakeAtMost($mustBeFunction(f, "This value"), count, "This value");
}

export function $mustBeNoBuffer<T>(cell: T): void {
  const face = $faceOf(cell);
  if (face !== EMPTY) check($global("Object").getPrototypeOf($global("Object").getPrototypeOf(face)) === $global("Object").getPrototypeOf($global("Uint8Array").prototype));
}

export function $disposerOfJs(x: unknown, isAsync: boolean): () => unknown {
  if (x == null) return () => undefined;
  const later = isAsync ? x[Symbol.asyncDispose] : undefined, now = later ?? x[Symbol.dispose];
  check(typeof now === "function");
  return () => (later == null ? void $H.call0(now, x) : $H.call0(now, x));
}

export function $asyncIteratorOfJs(source: unknown): unknown {
  return $H.asyncIteratorOf(source);
}

export function $newFunctionLike(f, door: Native): JSObject {
  const about = $nameOfFunction(f, true), at = about.indexOf(" "), name = about.slice(at + 1), kind = about[at - 1] > "9" ? about[at - 1] : "";
  if (name.startsWith("\x04")) return name.slice(1).split(".").reduce<unknown>((holder, key) => holder[key], $global("globalThis")) as JSObject;
  return kind !== "" || name < " " ? $H.newFunctionOf(kind, name, Number.parseInt(about) as u8, door) : $H.newFunction(name, Number.parseInt(about) as u8, door);
}

/** It has the face of `f`, which keeps it. */
export function $standIn<From, To>(f: From, from: int, to: int): To {
  const face = $asObject($anyOf(f));
  return $recall<To>(face) ?? $remember<To>(face, $passingOn<From, To>(f));
}

export function $isSameFunction<A, B>(a: A, ofA: int, b: B, ofB: int): boolean {
  return $faceOf(a) !== EMPTY && $faceOf(a) === $faceOf(b);
}
