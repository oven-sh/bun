import * as P from "../primitives.ts";

// What crosses between Dough and JavaScript. The compiler writes the rest: compiler/border.ts.

/** Traps unless it is one. */
export declare function $in<T>(v: unknown, what: string, how?: u8): T;
/** It leaves the original where it is. */
export declare function $copied<T>(x: T): unknown;
export declare function $moved<T>(x: Own<T>): unknown;
export declare function $is<T>(v: unknown): boolean;
export declare function $add(o: JSObject, name: string, value: unknown): void;
export declare function $nameOf<T>(): string;
export declare function $exactly<T>(self: T): T;
export declare function $callback<T>(parameter: int, v: unknown, literal: T): T;
export declare function $runsJs<T>(f: T): boolean;
export declare function $writesTo<T>(f: T, argument: int): boolean;
export declare function $replacesIn<T>(f: T, argument: int): boolean;
export declare function $keeps<T>(f: T, argument: int): boolean;
export declare function $isListed<T>(): boolean;
export declare function $sharesBuffers(): boolean;
export declare function $comparesInterfaces(): boolean;
/** Whether a function of that type is called as a member of something, or by a method that passes more in JavaScript. */
export declare function $isCalledOn<T>(): boolean;
export declare function $isPassedOn<T>(): boolean;
/** Like `$copied`, also of what has an identity. */
export declare function $shown<T>(x: T): unknown;
export declare function $evaluate(module: int): void;
/** The second is a call, of which the arguments are for the constructor. */
export declare function $build<T>(newTarget: unknown, call: unknown): T;
export declare function $inSteady<T>(v: unknown, what: string, how?: u8): T;
export declare function $putBack<T>(into: unknown, copy: T): void;
export declare function $hasOriginals<T>(): boolean;
export declare function $isWord<T>(): boolean;
export declare function $canLook(f: unknown): boolean;
export declare function $canSee(f: unknown): boolean;
export declare function $canScript(f: unknown): boolean;
export declare function $key(name: string): Cache;
export declare function $pinned<T>(a: T): unknown;

export function $refused(v: unknown, what: string, wanted: string): never {
  "use cold";
  P.$raise($H.typeError($H.joined(what, " has to be ", $H.joined(wanted, ", not ", $H.kindOf(v)))));
}

export function $closed(why: string): never {
  "use cold";
  P.$raise($H.typeError(why));
}

function closedAs(first: string, second: string, third: string = ""): never {
  "use cold";
  $closed($H.joined(first, second, third));
}

/** What `cx->exc` is to be. */
export function $explain(trap: int, text: Uint8Array): unknown {
  return trap === 3 ? $H.exhausted("Maximum call stack size exceeded.") : trap === 2 ? $H.exhausted("Out of memory") : $H.trapError($fromLatin1(text));
}

export function $mustBeNew(newTarget: JSObject | undefined, c: unknown | Empty, name: string): void {
  if (newTarget === undefined) closedAs("Cannot call a class constructor ", name, " without |new|");
  if (newTarget !== c) closedAs(name, " is declared by a Dough module, so JavaScript cannot extend it");
}

export function $word(o: JSObject): unknown {
  "use inline";
  return P.$asWord(o);
}

export function $isSet(v: unknown | Empty): unknown {
  check(v !== EMPTY);
  return v;
}

export function $begins(): void {
  P.$fillSites();
}

// ── numbers ──

export function $inF32(v: unknown, what: string): f32 {
  const n = $in<number>(v, what);
  const single = Math.fround(n);
  if (single !== n && n === n) $refused(v, what, "f32");
  return single;
}

export function $inU64(v: unknown, what: string): u64 {
  if (!$H.isWord(v, false)) $refused(v, what, "a BigInt that fits u64");
  return $H.wordOf(v);
}

export function $inI64(v: unknown, what: string): i64 {
  if (!$H.isWord(v, true)) $refused(v, what, "a BigInt that fits i64");
  return wrapI64($H.wordOf(v));
}

// ── typed arrays ──

function mustBeTyped<T, A>(bytes: Uint8Array, v: unknown, kind: u8, size: Int<1, 8>, what: string): void {
  "use inline";
  if (bytes.length === 0 ? !$H.isTyped(v, kind) : !P.$isAligned(bytes, size)) $refused(v, what, $nameOf<A>());
}

/** JavaScript can take them away. */
export function $viewOf<T, A>(v: unknown, kind: u8, size: Int<1, 8>, what: string): View<A> {
  "use inline";
  const bytes = $H.bytesOf(v, kind);
  mustBeTyped<T, A>(bytes, v, kind, size, what);
  return P.$viewAs<T, A>(bytes);
}

export function $steadyViewOf<T, A>(v: unknown, kind: u8, size: Int<1, 8>, what: string): View<A> {
  "use inline";
  const bytes = $H.steadyBytesOf(v, kind);
  mustBeTyped<T, A>(bytes, v, kind, size, what);
  return P.$viewAs<T, A>(bytes);
}

export function $viewAs<T, A>(bytes: Uint8Array): View<A> {
  "use inline";
  return P.$viewAs<T, A>(bytes);
}

export function $borrow(v: unknown, what: string): void {
  if (!$H.borrow(v)) throw $H.typeError($H.joined(what, " can be resized, so it cannot be lent to a function that runs JavaScript", ""));
}

export function $takeTyped<T, A>(v: unknown, kind: u8, size: Int<1, 8>, what: string): A {
  mustBeTyped<T, A>($H.bytesOf(v, kind), v, kind, size, what);
  const stays = $H.share(v);
  if (stays === undefined) $refused(v, what, "the whole of a buffer that cannot be resized");
  if ($H.bytesOf(stays, kind).length === 0) return P.$typedNew<T, A>(0);
  return P.$ownedAs<T, A>(P.$alsoOwned($H.steadyBytesOf(stays, kind)));
}

export function $giveTyped<T, A>(a: Own<A>, kind: Int<0, 11>): unknown {
  return $sharesBuffers() ? $lendTyped<T, A>(a, kind) : $H.typedOf(P.$ownedBytes<T, A>(a), kind, false);
}

/** Of one that stays where it is for as long as it lives. */
export function $lendTyped<T, A>(a: A, kind: Int<0, 11>): unknown {
  return $H.sharerOf(P.$bytesIn<T, A>(a), kind) ?? $H.typedOf(P.$alsoOwned(P.$bytesIn<T, A>(a)), kind, true);
}

// ── what has a face ──

class Link {
  constructor(readonly next: unknown) {}
}

class Held<T> extends Link {
  constructor(
    readonly it: T,
    next: unknown,
  ) {
    super(next);
  }
}

export function $recall<T>(o: JSObject): T | null {
  for (let at = $H.heldBy(o); at instanceof Link; at = at.next) if ($is<Held<T>>(at)) return (at as Held<T>).it;
  return null;
}

export function $remember<T>(o: JSObject, it: Own<T>): T {
  $H.hold(o, new Held<T>(it, $H.heldBy(o)));
  P.$setFace(it, o);
  return it;
}

export function $faceOf<T>(it: T): unknown | Empty {
  "use inline";
  return P.$faceOf(it);
}

export function $mustBeFunction(v: unknown, what: string): JSObject {
  if (!$H.isFunction(v)) $refused(v, what, "a function");
  return v as JSObject;
}

export function $mustIgnoreThis(f: JSObject, what: string): void {
  if ($H.looksAtThis(f)) $refused(f, what, "a function that does not use 'this'");
}

export function $mustTakeAtMost(f: JSObject, count: u8, what: string): void {
  if (!$H.takesAtMost(f, count)) $refused(f, what, "a function with no more parameters than its type has");
}

export function $mustBeAdaptable(o: JSObject, what: string, wanted: string): void {
  if ($H.isDeclared(o) || $H.isFunction(o)) $refused(o, what, $H.joined("an ordinary object, or of a class that says 'implements ", wanted, "'"));
}

export function $mustBeNoFunction(v: unknown): void {
  if ($H.isFunction(v)) $refused(v, "This value", "no function");
}

export function $mustBeObject(v: unknown, what: string, wanted: string): JSObject {
  if (!$is<JSObject>(v)) $refused(v, what, wanted);
  return v as JSObject;
}

export function $cellOfTyped<T, A>(v: unknown, kind: u8, size: Int<1, 8>, what: string): Gc<A> {
  const o = $mustBeObject(v, what, $nameOf<A>());
  const known = $recall<Gc<A>>(o);
  if (known !== null) return known;
  mustBeTyped<T, A>($H.bytesOf(v, kind), v, kind, size, what);
  const stays = $H.keep(v);
  if (stays === undefined) closedAs(what, " cannot be kept: its buffer can be resized or, in Bun, is not the whole of one that native code has made");
  return $remember<Gc<A>>(stays as JSObject, P.$ownedAs<T, A>(P.$alsoOwned($H.steadyBytesOf(stays, kind))));
}

export function $faceOfTyped<T, A>(cell: Gc<A>, kind: Int<0, 11>): unknown {
  const known = P.$faceOf(cell);
  if (known !== EMPTY) return known;
  const face = $lendTyped<T, A>(cell, kind);
  $remember<Gc<A>>(face as JSObject, cell);
  return face;
}

// ── copies ──

/** What becomes of the original. 1: it is pinned if native code does not change it either. 2: it is given up otherwise. 4: it is noted as lent. */
export function $treat(o: JSObject, how: u8, isFixed: boolean, what: string): void {
  if (isFixed ? (how & 1) !== 0 && !$H.pin(o) : (how & 2) !== 0 && !$H.giveUp(o)) $refused(o, what, "something that can be handed over");
  if ((how & 4) !== 0) $H.note(o, isFixed);
}

export function $fixedForGood(v: unknown): unknown {
  $H.pin(v as JSObject);
  return v;
}

export function $lend(from: u32, isChanged: boolean, what: string): void {
  if (!$H.canBeLent(from, isChanged, false)) closedAs(what, " works on copies, which takes arguments that can be changed and have nothing in common");
}

export function $watch(from: u32, what: string): void {
  if (!$H.canBeLent(from, false, true)) closedAs(what, " works on copies, and cannot tell whether JavaScript changes these arguments meanwhile");
}

export function $mustBeOrdinary(v: unknown, what: string, wanted: string): JSObject {
  if (!$H.isOrdinary(v)) $refused(v, what, wanted);
  return v as JSObject;
}

export function $mustBeTuple(v: unknown, count: int, what: string, wanted: string): JSObject {
  if ($H.countIn(v) !== count) $refused(v, what, wanted);
  return v as JSObject;
}

export function $mustEnd(o: JSObject, at: int, what: string, wanted: string): void {
  if (!$H.endsAt(o, at)) $refused(o, what, $H.joined("a plain object with nothing but ", wanted, ", in that order"));
}

export function $data(o: JSObject, key: Cache, what: string): unknown {
  "use inline";
  const v = $H.dataOf(o, key);
  if (v === EMPTY) $unfit(what, " has to be a property that has a value and is not inherited");
  return v;
}

export function $found(o: unknown, key: Cache): unknown {
  "use inline";
  const v = $is<JSObject>(o) ? $H.dataOf(o as JSObject, key) : undefined;
  return v === EMPTY ? undefined : v;
}

export function $item(list: unknown, i: u32, what: string): unknown {
  const v = $H.itemIn(list, i);
  if (v === EMPTY) closedAs(what, " has to be an array without holes or accessors");
  return v;
}

function roomFor<T>(all: T[], v: unknown, what: string): int {
  const count = $H.countIn(v);
  if (count < 0) $refused(v, what, "a plain array");
  makeRoom(all, count);
  return count;
}

export function $inWords<T>(v: unknown, what: string): T[] {
  const all: T[] = [], count = roomFor(all, v, what);
  for (const item of $H.numbersOf(v)) all.push($in<T>(item, what, 0));
  for (const item of $H.itemsOf(v)) {
    if (item === EMPTY) break;
    all.push($in<T>(item, what, 0));
  }
  for (let i = all.length; i < count; i++) all.push($in<T>($item(v, i, what), what, 0));
  return all;
}

function itemAs<T>(item: unknown | Empty, what: string): T {
  "use noinline";
  if (item === EMPTY) closedAs(what, " has to be an array without holes or accessors");
  return $in<T>(item, what, 0);
}

export function $asIf<T>(items: (unknown | Empty)[], what: string): View<T[]> {
  "use inline";
  return P.$asIf<T>(items, itemAs<T>(undefined, what));
}

function inCopies<T>(v: unknown, what: string, how: u8): T[] {
  const all: T[] = [], count = roomFor(all, v, what);
  for (let i = 0; i < count; i++) all.push($in<T>($item(v, i, what), what, how));
  return all;
}

export function $inList<T>(v: unknown, what: string, how: u8): T[] {
  const all = $isWord<T>() ? $inWords<T>(v, what) : inCopies<T>(v, what, how);
  if (how !== 0) $treat(v as JSObject, how, false, what);
  return all;
}

export function $inNumbers<T>(numbers: number[], what: string): T[] {
  const all: T[] = [];
  makeRoom(all, numbers.length);
  for (const item of numbers) all.push($in<T>(item, what, 0));
  return all;
}

function wordsOf<T>(all: T[]): (unknown | Empty)[] {
  const words: (unknown | Empty)[] = [];
  makeRoom(words, all.length);
  for (const item of all) words.push($copied(item));
  return words;
}

export function $wordsFor<T>(all: T[]): unknown {
  return $H.listOf(wordsOf(all));
}

export function $notThisWay(): never {
  "use noinline";
  $closed("This takes the door");
}

export function $outList<T>(all: Own<T[]>): unknown {
  if ($isWord<T>()) return $H.listOf(wordsOf(all));
  const list = $H.newList();
  if ($isCopy<T>()) {
    for (const item of all) $H.append(list, item);
    return list;
  }
  all.reverse();
  while (all.length > 0) $H.append(list, P.$vecPop(all));
  return list;
}

export function $copyList<T>(all: T[]): unknown {
  if ($isWord<T>()) return $H.listOf(wordsOf(all));
  const list = $H.newList();
  for (const item of all) $H.append(list, $copied(item));
  return list;
}

export function $copyFixed<T>(all: Fixed<T>): unknown {
  const list = $H.newList();
  for (const item of all) $H.append(list, $copied(item));
  return list;
}

export function $putBackList<T>(v: unknown, all: T[]): void {
  if ($isWord<T>()) return $H.refill(v, wordsOf(all));
  $H.cut(v, all.length);
  for (let i = 0; i < all.length; i++) {
    if ($hasOriginals<T>()) $putBack($item(v, i, ""), all[i]);
    else $H.putItem(v, i, $copied(all[i]));
  }
}

// ── originals, see compiler/seeing.ts ──

export function $asTree<T>(v: unknown): View<T> {
  "use inline";
  return P.$asTree<T>(v);
}

export function $original<T>(x: T): unknown {
  "use inline";
  return P.$original<T>(x);
}

export function $raise(e: unknown): never {
  "use cold";
  P.$raise(e);
}

export function $unfit(what: string, why: string): never {
  "use cold";
  $closed(what + why);
}

export function $trapped(why: string): never {
  "use cold";
  P.$raise($H.trapError(why));
}

export function $mustBeList(v: unknown, what: string): JSObject {
  "use inline";
  const list = $mustBeObject(v, what, "a plain array");
  if (!$H.isPlainList(list, $key(" length"))) $refused(v, what, "a plain array");
  return list;
}

export function $count(list: JSObject): Int<0, 2147483647> {
  "use inline";
  const count = $H.lengthIn(list, $key(" length"));
  if (count < 0) $unfit("JavaScript", " has made something else of an array that a function uses");
  return count;
}

export function $countNumbers(list: JSObject): Int<0, 2147483647> {
  "use inline";
  return $count(list);
}

function $itemFarOff(list: JSObject, i: int, where: string): unknown {
  "use cold";
  if (i < 0 || i >= $count(list)) $trapped(where);
  const v = $H.rareItem(list, i);
  if (v === EMPTY) $unfit("This", " has to be an array without holes or accessors");
  return v;
}

export function $itemAt(list: JSObject, i: int, where: string): unknown {
  "use inline";
  const v = $H.itemAt(list, i);
  return v === EMPTY ? $itemFarOff(list, i, where) : v;
}

function $notReplaced(list: JSObject, i: int, where: string): never {
  "use cold";
  $itemFarOff(list, i, where);
  $closed("This array cannot be changed");
}

export function $replaceAt(list: JSObject, i: int, v: unknown, where: string): void {
  "use inline";
  if (!$H.replaceItem(list, i, v)) $notReplaced(list, i, where);
}

export function $swapIn(list: JSObject, i: int, k: int, where: string): void {
  "use inline";
  const one = $itemAt(list, i, where), other = $itemAt(list, k, where);
  $replaceAt(list, i, other, where);
  $replaceAt(list, k, one, where);
}

export function $pushTo(list: JSObject, v: unknown): void {
  "use inline";
  if (!$H.pushTo(list, v)) $unfit("This array", " cannot be changed");
}

export function $popFrom(list: JSObject, where: string): unknown {
  "use inline";
  const v = $H.popFrom(list);
  if (v === EMPTY) $notReplaced(list, $count(list) - 1, where);
  return v;
}

export function $cutTo(list: JSObject, length: int): void {
  "use inline";
  if (!$H.shorten(list, length)) $closed("This array cannot be changed");
}

export function $noItems(): JSObject {
  "use inline";
  return $H.newList();
}

export function $putData(o: JSObject, key: Cache, v: unknown, what: string): void {
  "use inline";
  if (!$H.putData(o, key, v)) $unfit(what, " has to be a property that can be written");
}

/** What `for...of` does with a value of JavaScript. */
export class $Iteration {
  private readonly iterator: unknown;
  private readonly next: unknown;
  private item: unknown = undefined;

  constructor(of: unknown) {
    this.iterator = $H.call0(of[$H.wellKnown("iterator")], of);
    this.next = this.iterator.next;
  }

  $next(): boolean {
    const step = $mustBeObject($H.call0(this.next, this.iterator), "The result of an iterator", "an object") as unknown;
    if (step.done) return false;
    this.item = step.value;
    return true;
  }

  $cur(): unknown {
    return this.item;
  }

  $close(): void {
    this.iterator.return?.();
  }
}

export function $iterate(of: unknown): $Iteration {
  return new $Iteration(of);
}

/** For a pattern, which finds `undefined` beyond the end. */
export function $itemsOf(of: unknown): unknown {
  const list = $H.newList();
  for (const item of of) $H.append(list, item);
  return list;
}

export function $appendAll(list: JSObject, from: Each<unknown>): void {
  for (const item of from) $H.append(list, item);
}

export function $isList(v: unknown): boolean {
  return $H.isList(v);
}

export function $asObject(v: unknown): JSObject {
  "use inline";
  return v as JSObject;
}

export function $inMap<K, V>(v: unknown, what: string, how: u8): Map<K, V> {
  if (!$H.isTable(v, true)) $refused(v, what, "a Map");
  const all = new Map<K, V>(), entries = $H.entriesOf(v);
  for (let i = 0; i < $H.countIn(entries); i += 2) all.set($in<K>($item(entries, i, what), what, how), $in<V>($item(entries, i + 1, what), what, how));
  if (how !== 0) $treat(v as JSObject, how, false, what);
  return all;
}

export function $putBackMap<K, V>(v: unknown, all: Map<K, V>): void {
  $H.clear(v);
  for (const [key, value] of all) check($H.enter(v, $copied(key), $copied(value)));
}

export function $copyMap<K, V>(all: Map<K, V>): unknown {
  const made = $H.newTable(true);
  $putBackMap<K, V>(made, all);
  return made;
}

export function $inSet<K>(v: unknown, what: string, how: u8): Set<K> {
  if (!$H.isTable(v, false)) $refused(v, what, "a Set");
  const all = new Set<K>(), entries = $H.entriesOf(v);
  for (let i = 0; i < $H.countIn(entries); i += 2) all.add($in<K>($item(entries, i, what), what, how));
  if (how !== 0) $treat(v as JSObject, how, false, what);
  return all;
}

export function $putBackSet<K>(v: unknown, all: Set<K>): void {
  $H.clear(v);
  for (const key of all) check($H.enter(v, $copied(key), undefined));
}

export function $copySet<K>(all: Set<K>): unknown {
  const made = $H.newTable(false);
  $putBackSet<K>(made, all);
  return made;
}

export function $listOf<A>(...all: A): JSObject {
  const list = $H.newList();
  for (const item of all) $H.append(list, item);
  return list;
}

export function $followedBy<T>(list: JSObject, rest: T[]): JSObject {
  for (const item of rest) $H.append(list, item);
  return list;
}

/** Where an object keeps what stands for one of its fields. */
export class $Beside implements Value {
  constructor(
    private readonly o: JSObject,
    private readonly field: u32,
  ) {}

  get face(): unknown {
    return $H.faceOfField(this.o, this.field);
  }

  set face(v: unknown) {
    $H.setFaceOfField(this.o, this.field, v);
  }
}

/** An object of JavaScript that passes for an interface. */
export abstract class $Adapter {
  constructor(readonly of: unknown) {}
}

export function $rememberObject<T>(o: JSObject, it: T): T {
  $H.hold(o, new Held<T>(it, $H.heldBy(o)));
  return it;
}

export function $objectBehind<T>(x: T): unknown {
  const it = P.$asWord(x);
  return it instanceof $Adapter ? it.of : it;
}

export function $unusable(why: string): unknown {
  const refuse: Native = (self, args, newTarget) => {
    "use door";
    $closed(why);
  };
  const traps = $H.newObject();
  $add(traps, "get", $H.newFunction("", 0, refuse));
  const proxy = $global("Proxy");
  return new proxy($global("Object"), new proxy(traps, traps));
}
