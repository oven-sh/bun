import { $hasJobs } from "../async.ts";
import { $asWord, $hashOfKey } from "../primitives.ts";

// For programs without an engine

/** Only to be compared */
export function $identityOf<T>(x: T): unknown {
  return x;
}

export function $wordOfAny(x: unknown): u64 {
  if (x instanceof Holder) return x.$word();
  return typeof x === "bigint" ? x.low64() : u64($hashOfKey(x));
}

/** The function itself, which only the collector is to look at */
export function $bare<F>(f: F): unknown {
  return $asWord(f);
}

/** What it is known by */
export function $knownBy(x: unknown): unknown {
  return x instanceof Holder ? x.$bare() : x;
}

/** Who reads it from a list gets `undefined`. It is known by its address. */
export function $theHole(): unknown {
  "use inline";
  return "\x01no value\x01";
}

export function $filled(x: unknown): unknown {
  "use inline";
  return isSameWord(x, $theHole()) ? undefined : x;
}

abstract class Holder {
  abstract $holdsSame(other: unknown): boolean;
  abstract $word(): u64;
  abstract $bare(): unknown;
  abstract $call0(self: unknown): unknown;
  abstract $call1(self: unknown, a: unknown): unknown;
  abstract $call2(self: unknown, a: unknown, b: unknown): unknown;
  abstract $call3(self: unknown, a: unknown, b: unknown, c: unknown): unknown;
  abstract $call4(self: unknown, a: unknown, b: unknown, c: unknown, d: unknown): unknown;
  abstract $callAll(self: unknown, all: unknown[]): unknown;
  abstract $isPlain(): boolean;
  abstract $makes(): boolean;
  abstract $forms(): Gc<Form[]>;

  $asks(): boolean {
    return false;
  }

  $sort(): string {
    return "Function";
  }

  $text(): string {
    return $unknownText();
  }

  $written(): string {
    return "";
  }

  $writtenAt(): i32 {
    return 0;
  }
}

/** Without types, `$asMade` has one arm for the functions of all types. To ask again tells them apart. */
export abstract class $HeldCode extends Holder {}

/** A function where anything may be */
export class $Held<F> extends $HeldCode {
  constructor(readonly f: F) {
    super();
  }

  $call0(self: unknown): unknown {
    return called(this.f, self);
  }

  $call1(self: unknown, a: unknown): unknown {
    return called(this.f, self, a);
  }

  $call2(self: unknown, a: unknown, b: unknown): unknown {
    return called(this.f, self, a, b);
  }

  $call3(self: unknown, a: unknown, b: unknown, c: unknown): unknown {
    return called(this.f, self, a, b, c);
  }

  $call4(self: unknown, a: unknown, b: unknown, c: unknown, d: unknown): unknown {
    return called(this.f, self, a, b, c, d);
  }

  $callAll(self: unknown, all: unknown[]): unknown {
    if ($hasMember(this.f, "$run")) return this.f.$run(self, all);
    return $calledLoosely(this.f, all, self);
  }

  $isPlain(): boolean {
    return typeof this.f === "function" && !$isClass(this.f);
  }

  $sort(): string {
    if ($hasMember(this.f, "$run")) return this.f.boundTo === undefined ? this.f.sort : $sortOf(this.f.boundTo);
    if (typeof this.f !== "function" || $isClass(this.f)) return "Function";
    const sort = $sortAndName(this.f).charCodeAt(1);
    return sort === 49 ? "AsyncFunction" : sort === 50 ? "GeneratorFunction" : sort === 51 ? "AsyncGeneratorFunction" : "Function";
  }

  $text(): string {
    return typeof this.f === "function" ? $textBehind(this.f) : $unknownText();
  }

  $written(): string {
    return typeof this.f !== "function" || $isClass(this.f) ? $unknownText() : $sortAndName(this.f).slice(3).split("\0")[0];
  }

  $writtenAt(): i32 {
    return typeof this.f !== "function" || $isClass(this.f) ? 0 : Number($sortAndName(this.f).split("\0").at(1) ?? "0") | 0;
  }

  $makes(): boolean {
    if ($hasMember(this.f, "$run")) return this.f.$canMake;
    if (typeof this.f !== "function" || $isClass(this.f)) return true;
    const sort = $sortAndName(this.f).charCodeAt(0);
    return sort === 49 || sort === 51;
  }

  $asks(): boolean {
    return typeof this.f === "function" && !$isClass(this.f) && $sortAndName(this.f).charCodeAt(0) === 51;
  }

  $word(): u64 {
    return u64($formsOf<F>(this.f, $numberOfType(this.f))?.[0].hash ?? identityHash(this.f));
  }

  $bare(): unknown {
    return $formsOf<F>(this.f, $numberOfType(this.f))?.[0].bare ?? $bare(this.f);
  }

  $forms(): Gc<Form[]> {
    return formsFor<F>(this.f, $numberOfType(this.f));
  }

  $holdsSame(other: unknown): boolean {
    return other instanceof Holder && $asHeldLike(other, this.f, (it): boolean => ($sameType(it.f, this.f) ? it.f === this.f : $standsFor(it.f, this.f)));
  }
}

/** What the library has that can be called like a function */
export abstract class $Callable extends Holder {
  private readonly forms: Gc<Form[]> = [];

  $forms(): Gc<Form[]> {
    if (this.forms.length === 0) this.forms.push(new Form(-1, identityHash(this), this));
    return this.forms;
  }

  $call0(self: unknown): unknown {
    return this.$callAll(self, []);
  }

  $call1(self: unknown, a: unknown): unknown {
    return this.$callAll(self, [a]);
  }

  $call2(self: unknown, a: unknown, b: unknown): unknown {
    return this.$callAll(self, [a, b]);
  }

  $call3(self: unknown, a: unknown, b: unknown, c: unknown): unknown {
    return this.$callAll(self, [a, b, c]);
  }

  $call4(self: unknown, a: unknown, b: unknown, c: unknown, d: unknown): unknown {
    return this.$callAll(self, [a, b, c, d]);
  }

  $isPlain(): boolean {
    return false;
  }

  $makes(): boolean {
    return false;
  }

  $word(): u64 {
    return u64(identityHash(this));
  }

  $bare(): unknown {
    return this;
  }

  $holdsSame(other: unknown): boolean {
    return false;
  }
}

function called<F, A extends unknown[]>(f: F, self: unknown, ...args: A): unknown {
  "use inline";
  if ($hasMember(f, "$run")) return f.$run(self, args);
  if ($fits<$Painter>(f) && args.length < 2) return $$unreached(f);
  return $calledLoosely(f, args, self);
}

declare function $isClass(x): boolean;
declare function $sortOfFunction(f): string;
declare function $asHeldLike(holder, f, each): boolean;
declare function $is<T>(x: unknown): boolean;

export function $isPlainFunction(x: unknown): boolean {
  return x instanceof Holder && x.$isPlain();
}

export function $canMake(f: unknown): boolean {
  return (f as Holder).$makes();
}

export function $sortOf(f: unknown): string {
  return (f as Holder).$sort();
}

export function $writtenName(f: unknown): string {
  return (f as Holder).$written();
}

export function $siteOfHeld(f: unknown): i32 {
  return (f as Holder).$writtenAt();
}

export function $textOfHeld(f: unknown): string {
  return (f as Holder).$text();
}

export function $sortAndName(f): string {
  return $sortOfFunction(f);
}

export function $asksForTarget(f: unknown): boolean {
  return (f as Holder).$asks();
}

export function $isHeld(x: unknown): boolean {
  return x instanceof Holder;
}

export function $call0(f: unknown, self: unknown): unknown {
  "use inline";
  return $is<$Held<() => unknown>>(f) ? called((f as $Held<() => unknown>).f, self) : (f as Holder).$call0(self);
}

export function $call1(f: unknown, self: unknown, a: unknown): unknown {
  "use inline";
  return $is<$Held<(a?: unknown) => unknown>>(f) ? called((f as $Held<(a?: unknown) => unknown>).f, self, a) : (f as Holder).$call1(self, a);
}

export function $call2(f: unknown, self: unknown, a: unknown, b: unknown): unknown {
  "use inline";
  return $is<$Held<(a?: unknown, b?: unknown) => unknown>>(f) ? called((f as $Held<(a?: unknown, b?: unknown) => unknown>).f, self, a, b) : (f as Holder).$call2(self, a, b);
}

export function $call3(f: unknown, self: unknown, a: unknown, b: unknown, c: unknown): unknown {
  "use inline";
  return $is<$Held<(a?: unknown, b?: unknown, c?: unknown) => unknown>>(f) ? called((f as $Held<(a?: unknown, b?: unknown, c?: unknown) => unknown>).f, self, a, b, c) : (f as Holder).$call3(self, a, b, c);
}

export function $call4(f: unknown, self: unknown, a: unknown, b: unknown, c: unknown, d: unknown): unknown {
  "use inline";
  return $is<$Held<(a?: unknown, b?: unknown, c?: unknown, d?: unknown) => unknown>>(f) ? called((f as $Held<(a?: unknown, b?: unknown, c?: unknown, d?: unknown) => unknown>).f, self, a, b, c, d) : (f as Holder).$call4(self, a, b, c, d);
}

export function $callAll(f: unknown, self: unknown, all: unknown[]): unknown {
  return (f as Holder).$callAll(self, all);
}

export function $callWith(f: unknown, all: unknown[]): unknown {
  return $callAll(f, all.at(0), all.slice(1));
}

declare function $originOf(f): unknown;
declare function $numberOfType(x): int;

export function $held<F>(f: F): unknown {
  return $originOf(f);
}

/** `to`: the number of the type, if it has to be the same one each time */
export function $letOut<To>(held: unknown, to: int): To {
  if ($is<$Held<To>>(held)) return (held as $Held<To>).f;
  return to < 0 ? $passingOn<unknown, To>(held) : standInAmong<unknown, To>((held as Holder).$forms(), held, to);
}

/** A function of the type `To` */
export function $calling<To>(f: unknown): To {
  return (...args) => f(...args);
}

/** A function out of `any`, which may look at `this` */
export class $Receiving {
  constructor(private readonly f: unknown) {}

  call<A extends unknown[]>(self: unknown, ...args: A): unknown {
    return $calledLoosely(this.f, args, self);
  }
}

export function $tellingThree(f: unknown, all: unknown, self: unknown): (a: unknown, b: unknown) => unknown {
  return (a, b) => $call3(f, self, a, b, all);
}

export function $tellingFour(f: unknown, all: unknown, self: unknown): (a: unknown, b: unknown, c: unknown) => unknown {
  return (a, b, c) => $call4(f, self, a, b, c, all);
}

const given = new $Ties<$Shared<$Record<unknown>>>();

/** A property of a function */
export function $givenTo<K>(f: unknown, key: K): unknown {
  check(!" prototype name length call apply bind caller arguments ".includes(" " + $keyText(key) + " "));
  $mustNotBeInherited($keyText(key));
  return given.get(f)?.$own($keyText(key));
}

export function $isGivenTo<K>(f: unknown, key: K): boolean {
  check(!" prototype call apply bind caller arguments ".includes(" " + $keyText(key) + " "));
  return key === "name" || key === "length" || given.get(f)?.$hasOwn(key) === true;
}

export function $isGivenAnything(f: unknown): boolean {
  return given.has(f);
}

export function $eachGivenTo(f: unknown, visit): void {
  given.get(f)?.$each(visit);
}

export function $giveTo<K>(f: unknown, key: K, value: unknown): void {
  check(!" prototype name length call apply bind caller arguments ".includes(" " + $keyText(key) + " "));
  if (!given.has(f)) given.set(f, new $Record<unknown>());
  given.get(f)!.$set(key, value);
}

function $isSame(a: unknown, b: unknown): boolean {
  return a === b;
}

export function $sameOfAny(a: unknown, b: unknown): boolean {
  if ($isSame(a, b)) return true;
  if (typeof a === "bigint") return typeof b === "bigint" && a === b;
  return a instanceof Holder && a.$holdsSame(b);
}

export function $typeof(x: unknown): string {
  if (typeof x === "number") return "number";
  if (typeof x === "string") return "string";
  if (typeof x === "boolean") return "boolean";
  if (typeof x === "undefined") return "undefined";
  if (typeof x === "symbol") return "symbol";
  return typeof x === "bigint" ? "bigint" : x instanceof Holder ? "function" : "object";
}

/** What the console shows for a function or a class */
export class $Verbatim {
  constructor(readonly text: string) {}

  $show(p): void {
    p.tinted("\x1b[36m", this.text);
  }
}

export function $verbatim(text: string): $Verbatim {
  return new $Verbatim(text);
}

class Form {
  constructor(
    readonly type: int,
    readonly hash: u32,
    readonly bare: unknown,
  ) {}
}

class FormOf<F> extends Form {
  constructor(
    readonly f: F,
    type: int,
  ) {
    super(type, identityHash(f), $bare(f));
  }
}

/** By function: all that it is known as */
const forms = new $Ties<Gc<Gc<Form[]>[]>>();

function noteForm<F>(f: F, type: int, all: Gc<Form[]>): void {
  all.push(new FormOf<F>(f, type));
  if (!forms.has($bare(f))) forms.set($bare(f), []);
  forms.get($bare(f))!.push(all);
}

export function $formsOf<F>(f: F, type: int): Gc<Form[]> | undefined {
  return forms.get($bare(f))?.find(each => each.some(it => it.type === type && (it as FormOf<F>).f === f));
}

export function $isSameFunction<A, B>(a: A, ofA: int, b: B, ofB: int): boolean {
  const all = $formsOf<A>(a, ofA);
  return all !== undefined && all === $formsOf<B>(b, ofB);
}

/** The same one each time. The types have numbers. */
export function $standIn<From, To>(f: From, from: int, to: int): To {
  return standInAmong<From, To>(formsFor<From>(f, from), f, to);
}

function formsFor<F>(f: F, type: int): Gc<Form[]> {
  const known = $formsOf<F>(f, type), all: Gc<Form[]> = known ?? [];
  if (known === undefined) noteForm<F>(f, type, all);
  return all;
}

function standInAmong<From, To>(all: Gc<Form[]>, f: From, to: int): To {
  for (const it of all) if (it.type === to) return (it as FormOf<To>).f;
  const made = $passingOn<From, To>(f);
  noteForm<To>(made, to, all);
  return made;
}

const UNKNOWN = "\uffff?";

function nothing(isNull: boolean): string {
  return isNull ? "null" : "undefined";
}

export function $notObject(isNull: boolean, text: string): never {
  throw new TypeError(text === "" ? UNKNOWN : nothing(isNull) + " is not an object (evaluating '" + text + "')");
}

export function $lacksPrivate(text: string): never {
  throw new TypeError(text === "" ? UNKNOWN : text);
}

export function $notToTakeApart(isNull: boolean, name: string): never {
  throw new TypeError("Cannot destructure property '" + name + "' from null or undefined value");
}

export function $notFunction(isNull: boolean, f: string, call: string): never {
  throw new TypeError(f === "" || call === "" ? UNKNOWN : f + " is not a function. (In '" + call + "', '" + f + "' is " + nothing(isNull) + ")");
}

export function $known(message: string): string {
  check(message !== UNKNOWN);
  return message;
}

export function $unknownMessage(): string {
  return UNKNOWN;
}

export function $isUnknown(message: string): boolean {
  return message === UNKNOWN;
}

export function $notToCall<T>(x: T, f: string, call: string): never {
  const what = typeof x === "string" ? '"' + x + '"' : x == null || typeof x !== "object" ? $textOf(x) : "an instance of " + $nameOfClass(x);
  const isTagged = $asMade(x, (it): boolean => ($hasMember(it, "$staysOpen") ? it.$staysOpen || $mayBeHelper() : $hasMember(it, "$shape") ? it.$standsInLibrary || $mentions("toStringTag") : $hasMember(it, "@@toStringTag")));
  throw new TypeError(f === "" || call === "" || isTagged ? UNKNOWN : f + " is not a function. (In '" + call + "', '" + f + "' is " + what + ")");
}

export function $notToCallAt(x: unknown, where: string): never {
  "use cold";
  check(typeof x !== "function");
  const at = where.indexOf("\n");
  if (typeof x === "symbol" || typeof x === "bigint") $notToCall(0, "", "");
  $notToCall(x, where.slice(0, at), where.slice(at + 1));
}

export function $mustBeCallback(f: unknown, complaint: string, mayLack: boolean): unknown {
  if (!(f instanceof Holder) && !(mayLack && f === undefined)) throw new TypeError(complaint === "" ? $unknownMessage() : complaint);
  return f;
}

export function $makesNothing(f: unknown, text: string): never {
  check(f === null || (typeof f !== "object" && typeof f !== "function"));
  throw new TypeError((typeof f === "string" ? '"' + f + '"' : String(f)) + " is not a constructor (evaluating '" + text + "')");
}

export function $isNotDefined(name: string): unknown {
  throw new ReferenceError(name + " is not defined");
}

/** Bun takes `false` for less. */
export function $asOrder(f: unknown, complaint: string): (a: unknown, b: unknown) => number {
  if ($mustBeCallback(f, complaint, true) === undefined) return (a, b) => $compare($textOf(a), $textOf(b));
  return (a, b) => {
    const order = $call2(f, undefined, a, b);
    return typeof order === "number" ? order : order === false ? -1 : $numberFor(order);
  };
}

export function $mustBeCalled(f: unknown, where: string): void {
  "use inline";
  if (!(f instanceof Holder)) $notToCallAt(f, where);
}

let depth: i32 = 0;

export function $depth(): i32 {
  return depth;
}

export function $deeper(): void {
  if (depth >= 45000) throw new RangeError("Maximum call stack size exceeded.");
  stackGuard();
  depth++;
}

export function $back(): void {
  depth--;
}

/** What has been suspended may go on further up. */
export function $setDepth(before: i32): void {
  if (before < depth) depth = before;
}

export function $putDepth(to: i32): void {
  depth = to;
}

/** In Bun that takes more turns, which nobody is to see. */
export function $$imported(waited: null): void {
  check(!$hasJobs());
}

/** What it would throw says something else. */
export function $$unfailing(f: (path: string) => string, path: string): string {
  try {
    return f(path);
  } catch {
    check(false);
    return "";
  }
}

export function $$leftOut(): unknown {
  "use noinline";
  return check(false);
}
