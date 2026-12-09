// What the compiler tells about types: see compiler/usual.ts
import { $vecPush } from "../primitives.ts";

export const enum $Kind {
  Primitive,
  List,
  Typed,
  Map,
  Set,
  Record,
  Object,
  Instance,
  Function,
  Class,
  OfLibrary,
  Error,
  /** In a guest: JavaScript has to be asked. */
  Foreign,
  /** Ask `$asMade`. */
  Open,
}

declare function $countsDepth(): boolean;

/** For who resumes what has been suspended */
export function $depthHere(): i32 {
  return $countsDepth() ? $depth() : 0;
}

export function $depthAgain(before: i32): void {
  if ($countsDepth()) $putDepth(before);
}

export declare function $kindOf(x): $Kind;
/** Of a function, a class or the class of an instance */
export declare function $classNameOf(x): string;
/** The methods and accessors, with commas between them */
export declare function $inheritedBy(x): string;
/** How many parameters */
export declare function $takes(f): int;
export declare function $hasOwn(x, key): boolean;
/** `x` is as it has been made, so that it does not matter what subclasses have. */
export declare function $hasMember(x, name): boolean;
export declare function $isPromise(x): boolean;
export declare function $addsToErrors(): boolean;
export declare function $isTuple(x): boolean;
/** A class that is only known at run time */
export declare function $isMeta(x): boolean;
export declare function $titleOfClass(x): string;
export declare function $mustBeShared<V>(): void;
/** It may be passed what it is called on. */
export declare function $isTold(f): boolean;
export declare function $isGuest(): boolean;
export declare function $isUntyped(): boolean;
/** An error whose message is not known is better than a trap. */
export declare function $throwsUnknown(): boolean;
export declare function $isOpened(): boolean;

export function $hasNoTypes() {
  return $isUntyped() && (!$mentions("%mixed") || $isOpened());
}

export declare function $$isSentTo(source): boolean;
export declare function $$mayBeTold(source): boolean;
export declare function $$passesAll(): boolean;
/** It is a generator that can be told, or an iterator that the program has written. */
export declare function $$isAsked(it): boolean;
export declare function $$returning(): unknown;
/** A cursor becomes an object. */
export declare function $$kept<T>(it: T): T;
export declare function $$applied<T>(it: T): T;
/** Its `[Symbol.iterator]` is one that can be sent values. */
export declare function $makesGenerator(source): boolean;
declare function $isSparse(list): boolean;
export declare function $tellsHoles(list): boolean;
/** In the form in which the program keeps it */
export declare function $asKept(x);
/** There is a value for a hole. */
declare function $holdsHoles(list): boolean;
export declare function $kindOfHoles(list): i32;
export declare function $kindOfItems(list): i32;
export declare function $membersOfList(list): string;
/** `?` if they are not listed */
export declare function $membersOf(x): string;

/** What treats holes in another way than `undefined` traps if it cannot tell them apart. */
export function $mustBeDense(list): void {
  if ($holdsHoles(list)) for (let i = 0; hasHoles && i < list.length; i++) check(!$isHole(list, i));
  else if ($tellsHoles(list)) for (let i = 0; i < list.length; i++) check(!$isHole(list, i));
  else if ($isSparse(list) || ($mayHaveNothing(list) && (hasGaps || (hasHoles && $mentions("%mixed"))))) for (const x of list) check(x !== undefined);
}

/** Unless it asks `$isHole` */
export function $mustTellHoles(list): void {
  if (!$holdsHoles(list) && !$tellsHoles(list) && !$hasMember(list, "$items")) $mustBeDense(list);
}

/** What is at the index, be it `$hole`, or `undefined` if that cannot be */
declare function $rawAt(list, i: int): unknown;

export function $isHole(list, i: int): boolean {
  "use inline";
  if ($tellsHoles(list)) return list[i] === undefined && $nothingIsHole($kindOfHoles(list));
  return $isUntyped() && isSameWord($rawAt(list, i), $theHole());
}

let sunkIn: i32 = 0;

export function $sink(kind: i32, at: int): void {
  check(at < 0);
  sunkIn |= kind;
}

export function $mustNotBeSunk(kind: i32, at: number): void {
  check(at >= 0 || (sunkIn & kind) === 0);
}

let holesIn: i32 = 0;
let nothingsIn: i32 = 0;

export function $nothingIsHole(kind: i32): boolean {
  check((holesIn & nothingsIn & kind) === 0);
  return (holesIn & kind) !== 0;
}

export function $noteNothing(kind: i32, is: boolean): void {
  "use inline";
  if (is) nothingsIn |= kind;
}

export function $noteNothings(kind: i32, list, from: int, count: int): void {
  for (let i = from; (nothingsIn & kind) === 0 && i < list.length && i - from < count; i++) if (list[i] === undefined) nothingsIn |= kind;
}


export function $fillHoles<T>(list: T[], from: int): void {
  if ($tellsHoles(list)) $noteNothings($kindOfHoles(list), list, from, list.length);
  if ($isUntyped() && $isPartOf<unknown, T>()) for (let i = from; hasHoles && i < list.length; i++) if ($isHole(list, i)) list[i] = undefined;
}

/** Whether it has holes. They come last. */
export function $sortedAroundHoles<T>(list: T[], order?: (a: T, b: T) => number): boolean {
  const all = list.length;
  let kept = 0;
  for (let i = 0; hasHoles && i < all; i++) if (!$isHole(list, i)) list[kept++] = list[i];
  if (!hasHoles || kept === all) return false;
  $truncate(list, kept);
  try {
    list.sort(order);
  } finally {
    $lengthen(list, all);
  }
  return true;
}

export function $unlessHole<T>(x: Own<T>): T {
  "use inline";
  if ($isDynamic(x)) return $filled(x);
  return x;
}

export function $$hole(): unknown {
  hasHoles = true;
  return $theHole();
}

export function $makeHole<K>(list: unknown[], key: K): boolean {
  const i = typeof key === "number" ? key : $toNumber($textOf(key));
  check(i >>> 0 === i);
  if (i < list.length) list[i >>> 0] = $$hole();
  return true;
}

let hasHoles = false;
/** Some are written as `undefined`. */
let hasGaps = false;

function $mayHaveNothing<L>(list: L): boolean {
  return typeof list !== "string" && !$isTuple(list) && $isPartOf<undefined, $ItemOf<L>>();
}

export function $lengthOfView(n: number): int {
  if (n <= -1) throw new RangeError("length cannot be negative");
  if (n >= 2 ** 53) throw new RangeError("length larger than (2 ** 53) - 1");
  return $integerOf(n);
}

export function $itemsThatFit(count: int, size: int): int {
  if (count > 4294967296 / size) throw new RangeError("Out of memory");
  return count;
}

/** Bun's stack has room for `most` levels. */
export function $nested(level: int, most: int): void {
  stackGuard();
  if (level > most) throw new RangeError("Maximum call stack size exceeded.");
}

/** They have to fit on Bun's stack. It is not known how much is there already. */
export function $mayBeArguments(count: int): void {
  if (count > 600000) areTooMany(count);
}

function areTooMany(count: int): never {
  "use cold";
  check(count > 640000);
  throw new RangeError("Maximum call stack size exceeded.");
}

export function $lengthOfList(n: number): int {
  if (n >>> 0 !== n) throw new RangeError("Invalid array length");
  return n >>> 0;
}

export function $lengthOfNewList(n: number): int {
  if (n >>> 0 !== n) throw new RangeError("Array length must be a positive integer of safe magnitude.");
  return n >>> 0;
}

export function $lengthToMake(n: number): int {
  return n >= 2 ** 32 ? $lengthOfNewList(n) : $integerOf(n);
}

export function $setIfFits<L, F>(list: L, from: F, offset: number = 0): void {
  const at = $integerOf(offset);
  if (at < 0) throw new RangeError("Offset should not be negative");
  if (at + from.length > list.length) throw new RangeError("Range consisting of offset and length are out of bounds");
  list.set(from, at);
}

export function $pairsIn<T>(rows: Each<unknown>): [T, T | undefined][] {
  const all: [T, T | undefined][] = [];
  for (const row of rows) all.push([row[0], row.at(1)]);
  return all;
}

export function $setLength<T>(list: T[], length: unknown): void {
  const count = $numberFor(length);
  if (count >>> 0 !== count) throw new RangeError("Invalid array length");
  if (count > list.length) $lengthen(list, count >>> 0);
  else list.length = count >>> 0;
}

/** The right side of `#x in o` */
export function $mustBeSearched(x): void {
  check(x !== null && (typeof x === "object" || typeof x === "function"));
}

export function $isNoStatic(key): boolean {
  check(typeof key !== "symbol" && key !== "arguments" && key !== "caller");
  return false;
}

export function $oneIsText(a, b): void {
  "use inline";
  check(typeof a === "string" || typeof b === "string");
}

export function $noteHoles(): void {
  hasHoles = hasGaps = true;
  holesIn = -1;
}

/** To a length that it has not been written to */
export function $lengthen<T>(list: T[], length: int): void {
  check(length - list.length <= 1 << 24);
  if ($tellsHoles(list)) holesIn |= $kindOfHoles(list);
  else if ($isUntyped() && $isPartOf<unknown, T>()) hasHoles = true;
  else hasHoles = hasGaps = true;
  while (list.length < length) $isUntyped() && $isPartOf<unknown, T>() ? list.push($theHole()) : $vecPush<T>(list, undefined);
}

export declare function $noteKeys(made, original: unknown, isAll: boolean): void;
/** What JavaScript has for an object of an object type, which can have more in it */
export declare function $seenAs(x): unknown | Empty;
export declare function $removed(x, key): boolean;
export declare function $fits<T>(x): boolean;
/** Calls `use` with `x` as what it has been made as, which is no union and has no subclass. */
/** Without types, `use` is only for primitives and for what has one of the kinds, classes or members in `only`, if there is `otherwise`. `"new"` says that it is of no subclass. */
export declare function $asMade(x, use, only?: string, otherwise?);
/** A unit for each key, if the object has such a list */
export declare function $orderOf(x);
export declare function $moreOf(x);
declare function $visitFields(x, visit, code?: int): void;

/** `x` is as it has been made. */
export function $eachField(x, visit): void {
  const face = $seenAs(x);
  if (face !== EMPTY) return $eachProperty(face, visit);
  if ($hasMember(x, "$eachOwn")) x.$eachOwn(visit);
  const keys = $orderOf(x), more = $moreOf(x);
  if (more !== undefined) return eachWithMore(x, keys, more, visit);
  if (keys === undefined) return $visitFields(x, visit);
  for (let i = $firstKey(keys); i < keys.length; i++) $visitFields(x, visit, keys.charCodeAt(i));
}

function eachWithMore(x, keys, more: $More, visit): void {
  check(!more.isAstray);
  const added = more.all.$keys();
  let next = 0, count = 0;
  const catchUp = (): void => {
    for (; next < added.length && more.placeOf(added[next]) <= count; next++) if (more.all.$hasOwn(added[next])) visit(added[next], more.all.$own(added[next]));
  };
  if (keys === undefined) $visitFields(x, (key, value) => (catchUp(), count++, visit(key, value)));
  else for (let i = $firstKey(keys); i < keys.length; i++) catchUp(), count++, $visitFields(x, visit, keys.charCodeAt(i));
  count = 2147483647;
  catchUp();
}

export function $isShut(mark): boolean {
  return typeof mark === "string" ? mark.startsWith(FROZEN) : mark === true;
}

export function $mustTakeFields(isShut: boolean): void {
  check(!isShut);
}

const FROZEN = "\uffff";

export function $firstKey(keys: string): int {
  return $mentions("freeze") && keys.startsWith(FROZEN) ? 1 : 0;
}

export function $frozen(keys: string): string {
  return keys.startsWith(FROZEN) ? keys : FROZEN + keys;
}

let frozenLists: $Ties<boolean> | null = null;
export function $isFrozenList(list): boolean {
  return $isShutList(list) && !isMild(list);
}

/** Not all changes are refused. */
function isMild(list): boolean {
  if (!$mentions("%seals") || !$mayBeAnything(list)) return false;
  return $hasRules(list) && $levelAside(list) < 3;
}

declare function $mayBeAnything(x): boolean;

export function $isShutList(list): boolean {
  return frozenLists !== null && frozenLists.has($identityOf(list));
}

export function $freezeList(list): void {
  (frozenLists ??= new $Ties<boolean>()).set($identityOf(list), true);
}

/** `a`, `b`, `c` are the first arguments, of which there are `count`. */
function refuseChange(length: int, how: string, count: int, a: number | undefined, b: number | undefined, c: number | undefined): void {
  const place = (given: number | undefined, otherwise: int): int => (given === undefined ? otherwise : $relative($integerOf(given), length));
  check(how !== "");
  if ((how === "sort" || how === "reverse") && length < 2) return;
  if (how === "fill" && place(b, 0) >= place(c, length)) return;
  if (how === "copyWithin" && (place(b, 0) >= place(c, length) || place(a, 0) >= length)) return;
  if (how === "length") $isRefused("Array length is not writable");
  const gone = count < 2 ? length - place(a, length) : Math.min(Math.max($integerOf(b ?? 0), 0), length - place(a, 0));
  if (how === "splice" ? gone > Math.max(count - 2, 0) && place(a, 0) + gone === length : length > 0 && (how === "pop" || (how === "shift" && length === 1))) throw new TypeError("Unable to delete property.");
  $isReadonly();
}

export function $mustBeThawed(list, how: string, count: int = 0, a?: number, b?: number, c?: number): void {
  "use inline";
  if (!$isShutList(list)) return;
  if (!isMild(list)) return refuseChange(list.length, how, count, a, b, c);
  check(false);
}

export function $mustHaveRoom(list, at: number): void {
  "use inline";
  if ($isShutList(list)) mustTake(list, at);
}

function mustTake(list, at: number): void {
  if (!isMild(list)) $isReadonly();
  if (!$mentions("%seals") || !$mayBeAnything(list)) return;
  if (at < list.length && !$isHole(list, at) ? $isFixedIn(list, $str(at)) : $levelAside(list) > 0 || (at >= list.length && $isFixedIn(list, "length"))) $isReadonly();
}

export function $noneIsShut(): boolean {
  "use inline";
  return !$mentions("freeze") || frozenLists === null;
}

export function $mustTakeLength(list, length: unknown): void {
  if (!$isShutList(list)) return;
  if (!isMild(list) || $isFixedIn(list, "length")) $isRefused("Array length is not writable");
  for (let i = list.length - 1; i >= 0 && i >= $numberFor(length); i--) {
    if (!$isHole(list, i) && $staysIn(list, $str(i))) $setLength(list, i + 1), $isRefused("Unable to delete property.");
    $dropRule(list, $str(i));
  }
}

export function $mustBeWarm(isFrozen: true | undefined): void {
  "use inline";
  if (isFrozen) $isReadonly();
}

export function $mustNeverBeFrozen(isFrozen: true | undefined): void {
  check(!isFrozen);
}

/** Code that is not strict is writing: 1, and 2 if it is ready to go on. */
let laxity: int = 0;
const FORGIVEN = "%forgiven";

export function $beLax(how: int): void {
  "use inline";
  if ($mentions("%sloppy")) laxity = how;
}

/** Around code of the program that runs for a write */
export function $laxity(): int {
  "use inline";
  if (!$mentions("%sloppy")) return 0;
  const was = laxity;
  laxity = 0;
  return was;
}

export function $forgive(e: unknown): void {
  if ($laxity() !== 2 || e !== FORGIVEN) throw e;
}

/** Code that is not strict is not told. */
export function $mayBeForgiven(): void {
  if (!$mentions("%sloppy")) return;
  check(laxity !== 1);
  if (laxity === 2) throw FORGIVEN;
}

export function $isRefused(why: string): never {
  $mayBeForgiven();
  throw new TypeError(why);
}

export function $$isReadonly(): never {
  throw new TypeError("Attempted to assign to readonly property.");
}

export function $isReadonly(): never {
  $isRefused("Attempted to assign to readonly property.");
}

export function $mustLetGo(keys: string, key: string): void {
  if (keys.startsWith(FROZEN)) check(keys.includes(key)), $isRefused("Unable to delete property.");
}

export function $mustBeOpen(keys: string): void {
  if (keys.startsWith(FROZEN)) $isReadonly();
}

export function $indexesFirst(keys: string, indexes: string): string {
  let all = keys.slice(0, $firstKey(keys));
  for (let i = 0; i < indexes.length; i++) if (keys.includes(indexes[i])) all += indexes[i];
  for (let i = $firstKey(keys); i < keys.length; i++) if (!indexes.includes(keys[i])) all += keys[i];
  return all;
}

export function $withKeys(keys: string, more: string): string {
  if (keys === "" && $firstKey(more) === 0) return more;
  let all = keys;
  for (let i = $firstKey(more); i < more.length; i++) if (!keys.includes(more[i])) all += more[i];
  return all;
}

export function $withoutKey(keys: string, key: string): string {
  const at = keys.indexOf(key);
  return at < 0 ? keys : keys.slice(0, at) + keys.slice(at + 1);
}

export function $keysAmong(keys: string, all: string): string {
  let kept = "";
  for (let i = 0; i < keys.length; i++) if (all.includes(keys[i])) kept += keys[i];
  return kept;
}

const INHERITED =
  " constructor toString toLocaleString valueOf hasOwnProperty isPrototypeOf propertyIsEnumerable __proto__ __defineGetter__ __defineSetter__ __lookupGetter__ __lookupSetter__ ";

export function $isInherited(key: string): boolean {
  return key.length >= 7 && !key.includes(" ") && INHERITED.includes(" " + key + " ");
}

export function $mustNotBeInherited(key: string): void {
  check(!$isInherited(key));
}

export function $mustNotBeAmong(key: string, names: string): void {
  $mustNotBeInherited(key);
  check(names === "" || !names.split(" ").includes(key));
}

export type $Flat<T> = T extends (infer U)[] ? U : T;

/** Whether the text of the program has this word: see compiler/marks.ts */
export declare function $mentions(word): boolean;

/** `f(first, at(1), at(2), ...)`, of which there are `count` */
export declare function $calledWith(f, first, at, count, self?);
/** `f(...args)`. What is missing is `undefined`. */
export declare function $calledLoosely(f, args, self?);

/** By its last parameter it differs from the functions of the program, which learn to do without an argument. */
export type $Painter = (text: string, style: string, none?: undefined) => string;

export function $listFrom<T>(at: (i: int) => T, from: int, to: int): T[] {
  const all: T[] = [];
  for (let i = from; i < to; i++) all.push(at(i));
  return all;
}

export function $isSameObject<A, B>(a: A, b: B): boolean {
  return isSameWord($identityOf(a), $identityOf(b));
}

export function $$unreached<T>(x: T): never {
  check(false);
  throw 0;
}

export function $variableChanges<K>(name: K, value: string | null): void {
  check(name !== "");
  if (name !== "TZ") return;
  if ($mentions("TZ") && !$isGuest()) $turnZone(value);
  else check(false);
}

export function $variable(name: string): string | undefined {
  return $mentions("env") ? process.env[name] : getenv(name);
}
