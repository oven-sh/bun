"use dough";
import { isProfiled } from "dough";
import { isOpen, isAllDoubles, isPacked, noteStoresToThis, straightIn } from "./index.ts";
import { ArgumentsObject, dropPlaitsWith, foundAgain, madeIndirectly } from "./index.ts";
import { copyFixed, EMPTY, fixed, originOf, stack as newStack, stackGuard, stackInUse, stackReady, stackUsed, isSpecialized, weak } from "dough";
import { Code, Desc, ErrorObject, JSObject, Loose, Kind, newObject, NO_SHAPE, O, observing, P, Peek, PlainObject, Prop, Realm, Resumable, rootShape, run, Scope, Shape } from "./index.ts";
import { conventions, handedAt, hasCopies, host, nativesCalled, nativesHanded, ProxyObject, withoutFrame } from "./index.ts";
import { concat, derivedResult, describe, JSArray, JSSymbol, keyToValue, listFrom, outlasting, realm, setRealm, throwRange, throwType, withHost } from "./index.ts";
import { asyncContext, captureTrace, compile, framePositions, frames, framesMaking, imaging, Making, natives, notAConstructor, noteThrown, noteUnusual, starred, watchNative, writtenName } from "./index.ts";
import type { Foreigner } from "./plait/natives.ts";
import type { JS, Key } from "./index.ts";

export const STACK_LIMIT = 640000;
/** The registers of all functions that are running. A window of 65536 fits above any base up to the limit. */
export const stack: Stack = newStack(STACK_LIMIT + 65536);
export const MOST_HANDED = 1024;
/** The registers of a copy that is handing over. It takes less code to put them here. */
export const handed: Stack = newStack(MOST_HANDED);
stackReady(handed, 0, MOST_HANDED);

/** So far, all of it has a value. */
export let ready: Int<0, 640000> = 0;

export function makeReady(count: int): void {
  "use cold";
  if (count > STACK_LIMIT) throwRange("Maximum call stack size exceeded.");
  const more = Math.min(count + 1024, STACK_LIMIT);
  stackReady(stack, ready, more);
  ready = more;
}

export function complete(from: int, to: int): void {
  "use noinline";
  for (let i = from; i < to; i++) stack[i] = undefined;
}

/** For a function that cannot tell what is undefined from what is not given. */
export function callCompleted(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined): JS {
  "use noinline";
  const code = fn.code;
  if (args.base + code.registers > ready) makeReady(args.base + code.registers);
  for (let i = args.length; i < code.parameters; i++) stack[args.base + i] = undefined;
  return code.entry(fn, self, code.needsArguments ? args : new Args(args.base, code.parameters), newTarget, null);
}

export class Machine implements Value {
  /** The first register that is free. */
  get top(): u32 {
    return stackUsed(stack);
  }

  /** The functions that are running, and where each one is. */
  depth: u32 = 0;
}
export const vm = new Machine();

export function setTop(top: u32): void {
  stackInUse(stack, top);
}

export function makeRoomFor(top: u32): void {
  if (top > ready) makeReady(top);
  setTop(top);
}

export class Args implements Value {
  constructor(
    readonly base: u32,
    readonly length: u32,
  ) {}

  at(i: u32): JS {
    "use early";
    "use open";
    return i < this.length ? stack[this.base + i] : undefined;
  }

  from(i: u32): Args {
    "use inline";
    return i < this.length ? new Args(this.base + i, this.length - i) : new Args(vm.top, 0);
  }

  toArray(): JS[] {
    const all: JS[] = [];
    for (let i = 0; i < this.length; i++) all.push(stack[this.base + i]);
    return all;
  }
}

/** Word by word: a wider load would have to wait for what has just been stored. */
export function copyRecent(to: Fixed<JS>, at: u32, from: Fixed<JS>, start: u32, count: u32): void {
  "use inline";
  if (count > 5) return copyFixed(to, at, from, start, count);
  if (count > 0) to[at] = from[start];
  if (count > 1) to[at + 1] = from[start + 1];
  if (count > 2) to[at + 2] = from[start + 2];
  if (count > 3) to[at + 3] = from[start + 3];
  if (count > 4) to[at + 4] = from[start + 4];
}

export function takeParameters(code: Code, base: u32, args: Args): void {
  code.counts = (code.counts | (1 << Math.min(args.length, 31))) >>> 0;
  copyRecent(stack, base, stack, args.base, Math.min(args.length, code.parameters));
}

export function reserve(count: u32): u32 {
  const base = vm.top;
  if (base + count > STACK_LIMIT) throwRange("Maximum call stack size exceeded.");
  setTop(base + count);
  return base;
}

function notCallable(f: JS): never {
  throwType(describe(f) + " is not a function");
}

/** `isPassed`: by `call`, in whose place it may have been noted */
export function callOther(f: JS, self: JS, args: Args, isPassed = false): JS {
  if (!(f instanceof JSObject)) notCallable(f);
  stackGuard();
  if (f instanceof Closure || !hasCopies()) return f.call(self, args);
  const depth = vm.depth & 0xffff, had = handedAt[depth] === framePositions[depth] ? nativesHanded[depth] : 0, it = withoutFrame(f, self);
  if (had <= 0xffff && it instanceof NativeFunction && !(isPassed && it.place === (had || nativesCalled[depth]))) nativesHanded[depth] = (had | (it.place << (had === 0 ? 0 : 16))) >>> 0;
  else nativesHanded[depth] = had;
  handedAt[depth] = framePositions[depth];
  const result = f.call(self, args);
  nativesHanded[depth] = had;
  return result;
}

/** Whoever catches an exception puts the top of the stack back. */
function finish(f: JS, self: JS, base: u32, count: u32): JS {
  const args = new Args(base, count);
  const result = f instanceof Closure && f.code.isPlain ? run(f, self, args, undefined, null) : callOther(f, self, args);
  setTop(base);
  return result;
}

export function call0(f: JS, self: JS): JS {
  "use noinline";
  "use values";
  if (!isSpecialized() && f instanceof Closure && isOpen(f)) return straightIn(f, self, 0, undefined, undefined, undefined, undefined);
  return finish(f, self, vm.top, 0);
}

export function call1(f: JS, self: JS, a: JS): JS {
  "use noinline";
  "use values";
  if (!isSpecialized() && f instanceof Closure && isOpen(f)) return straightIn(f, self, 1, a, undefined, undefined, undefined);
  const base = reserve(1);
  stack[base] = a;
  return finish(f, self, base, 1);
}

export function call2(f: JS, self: JS, a: JS, b: JS): JS {
  "use noinline";
  "use values";
  if (!isSpecialized() && f instanceof Closure && isOpen(f)) return straightIn(f, self, 2, a, b, undefined, undefined);
  const base = reserve(2);
  stack[base] = a;
  stack[base + 1] = b;
  return finish(f, self, base, 2);
}

export function call3(f: JS, self: JS, a: JS, b: JS, c: JS): JS {
  "use noinline";
  "use values";
  if (!isSpecialized() && f instanceof Closure && isOpen(f)) return straightIn(f, self, 3, a, b, c, undefined);
  const base = reserve(3);
  stack[base] = a;
  stack[base + 1] = b;
  stack[base + 2] = c;
  return finish(f, self, base, 3);
}

export function call4(f: JS, self: JS, a: JS, b: JS, c: JS, d: JS): JS {
  "use noinline";
  "use values";
  if (!isSpecialized() && f instanceof Closure && isOpen(f)) return straightIn(f, self, 4, a, b, c, d);
  const base = reserve(4);
  stack[base] = a;
  stack[base + 1] = b;
  stack[base + 2] = c;
  stack[base + 3] = d;
  return finish(f, self, base, 4);
}

/** The arguments are where `reserve` has made room. */
export function callReserved(f: JS, base: u32, count: u32): JS {
  "use noinline";
  return finish(f, undefined, base, count);
}

export function callWithCopy(f: JS, self: JS, args: Args): JS {
  const base = reserve(args.length);
  copyRecent(stack, base, stack, args.base, args.length);
  return finish(f, self, base, args.length);
}

function pushed(values: JS[]): Args {
  const base = reserve(values.length);
  for (let i = 0; i < values.length; i++) stack[base + i] = values[i];
  return new Args(base, values.length);
}

export function callWith(f: JS, self: JS, values: JS[]): JS {
  const args = pushed(values);
  return finish(f, self, args.base, args.length);
}

/** From there on, a function whose result is that of a call leaves the call to its caller, if that is `callLast`. */
export const DEEP = 1000;
const LEFT = new JSSymbol("left to the caller");
let calledLast: u32 = 0;
let next: JS = undefined;
let nextSelf: JS = undefined;
const NO_VALUES: Gc<JS[]> = [];
let nextValues = NO_VALUES;
/** In their place, if there is room */
const nextFew = fixed<JS>(8, undefined);
let countOfFew: int = -1;

function seeThrough(): void {
  for (let isBound = false; ; ) {
    const behind = next instanceof ProxyObject && !isBound ? next.callsThrough() : null;
    isBound = next instanceof BoundFunction;
    if (behind !== null) {
      next = behind;
    } else if (next instanceof BoundFunction) {
      nextValues = [...next.bound, ...nextValues];
      nextSelf = next.self;
      next = next.target;
    } else if (next === realm.call && isCallable(nextSelf)) {
      next = nextSelf;
      nextSelf = nextValues.shift();
    } else if (next === realm.reflectApply && isCallable(nextValues.at(0)) && nextValues.at(2) instanceof JSObject) {
      const [f, self, list] = [nextValues[0], nextValues[1], nextValues[2]];
      nextValues = listFrom(list);
      next = f;
      nextSelf = self;
    } else if (next === realm.apply && isCallable(nextSelf)) {
      const [f, self, list] = [nextSelf, nextValues.at(0), nextValues.at(1)];
      nextValues = list == null ? [] : listFrom(list);
      next = f;
      nextSelf = self;
    } else {
      return;
    }
  }
}

export function callLast(f: JS, self: JS, values: JS[], depth: u32): JS {
  "use noinline";
  next = f;
  nextSelf = self;
  nextValues = values.slice();
  countOfFew = -1;
  return calledLast === depth ? LEFT : callInTurn(depth);
}

export function callLastWith(f: JS, self: JS, base: u32, count: u32): JS {
  setTop(base + count);
  const depth = vm.depth;
  if (!(f instanceof Closure) || count > nextFew.length) return callLast(f, self, new Args(base, count).toArray(), depth);
  next = f;
  nextSelf = self;
  for (let i = 0; i < count; i++) nextFew[i] = stack[base + i];
  countOfFew = count;
  return calledLast === depth ? LEFT : callInTurn(depth);
}

function takeFew(): Args {
  const all = new Args(reserve(countOfFew >>> 0), countOfFew >>> 0);
  for (let i = 0; i < all.length; i++) [stack[all.base + i], nextFew[i]] = [nextFew[i], undefined];
  return all;
}

function callInTurn(depth: u32): JS {
  const before = calledLast;
  try {
    for (;;) {
      if (countOfFew < 0) seeThrough();
      calledLast = next instanceof Closure && next.code.isPlain ? depth + 1 : 0;
      const callee = next, receiver = nextSelf, given = countOfFew < 0 ? pushed(nextValues) : takeFew();
      next = nextSelf = undefined;
      nextValues = NO_VALUES;
      countOfFew = -1;
      const result = finish(callee, receiver, given.base, given.length);
      if (result !== LEFT) return result;
    }
  } finally {
    calledLast = before;
  }
}

/** With the elements of `list` as arguments. */
function laidOut(list: ArgumentsObject): Args {
  const count = list.usualLength() >>> 0, base = reserve(count);
  copyRecent(stack, base, list.slots, 2, count);
  return new Args(base, count);
}

export function apply(f: JS, self: JS, list: JS): JS {
  if (list instanceof ArgumentsObject && list.isAsMade()) {
    const all = laidOut(list);
    return finish(f, self, all.base, all.length);
  }
  if (isAllDoubles(list)) {
    const count = list.doubles.length, base = reserve(count);
    for (let i = 0; i < count; i++) stack[base + i] = list.doubles[i];
    return finish(f, self, base, count);
  }
  if (!(list instanceof JSArray) || isPacked(list) || !list.isSimple()) return callWith(f, self, listFrom(list));
  const count = list.elems.length;
  const base = reserve(count);
  for (let i = 0; i < count; i++) {
    const v = list.elems[i];
    stack[base + i] = v === EMPTY ? undefined : v;
  }
  return finish(f, self, base, count);
}

export function constructFrom(f: JSObject, list: JSObject, newTarget: JSObject): JSObject {
  if (list instanceof ArgumentsObject && list.isAsMade()) {
    const all = laidOut(list);
    stackGuard();
    const made = f.construct(all, newTarget);
    setTop(all.base);
    return made;
  }
  if (!(list instanceof JSArray) || isPacked(list) || !list.isSimple()) return constructWith(f, listFrom(list), newTarget);
  const count = list.elems.length;
  const base = reserve(count);
  for (let i = 0; i < count; i++) {
    const v = list.elems[i];
    stack[base + i] = v === EMPTY ? undefined : v;
  }
  stackGuard();
  const result = f.construct(new Args(base, count), newTarget);
  setTop(base);
  return result;
}

export function constructWith(f: JSObject, values: JS[], newTarget: JSObject): JSObject {
  const args = pushed(values);
  stackGuard();
  const result = f.construct(args, newTarget);
  setTop(args.base);
  return result;
}

/** Runs `attempt`, and `recover` if that throws. What catches an exception of JavaScript has to do it through this. */
export function attempt<T>(body: () => T, recover: (thrown: JS) => T): T {
  const top = vm.top;
  const depth = vm.depth;
  const before = realm;
  try {
    return body();
  } catch (e) {
    setTop(top);
    vm.depth = depth;
    setRealm(before);
    const thrown = asThrown(e);
    if (asyncContext.tellsOwner) noteThrown(thrown, false);
    return recover(thrown);
  }
}

/** What JavaScript sees of an exception. */
export function asThrown(e: unknown): JS {
  return e instanceof Error ? realm.newError(e instanceof RangeError ? realm.rangeErrorProto : realm.errorProto, e.message) : e;
}

export function isCallable(v: JS): v is JSObject {
  return v instanceof JSObject && (v.flags & O.Callable) !== 0;
}

export function isConstructor(v: JS): v is JSObject {
  return v instanceof JSObject && (v.flags & O.Constructor) !== 0;
}

export function functionName(key: Key, prefix: string): string {
  if (!(key instanceof JSSymbol)) return concat(prefix, keyToValue(key) as string);
  if (key.isPrivate) return prefix + key.description!;
  return key.description === undefined ? prefix : concat(prefix, (key.asName ??= concat(concat("[", key.description), "]")));
}

function namePart(f: JS, key: string, prefix: string): void {
  if (f instanceof Closure && f.code.source.isNative && (f.flags & O.Lazy) !== 0 && (f.name.length <= 3 || f.name === key)) f.name = prefix + key;
}

/** Of scripts that stand for native code */
export function nameParts(key: Key, desc: Desc): void {
  if (typeof key !== "string") return;
  namePart(desc.getter, key, "get ");
  namePart(desc.setter, key, "set ");
}

/** With `length` and `name`, which are values */
export function beginsAsFunctions(f: JSFunction): boolean {
  const shape = f.ownShape;
  if ((f.flags & (O.Lazy | O.Guarded)) !== 0 || shape.count < 2 || ((shape.flagsAt(0) | shape.flagsAt(1)) & P.Accessor) !== 0) return false;
  return shape.table.keys[0] === "length" && shape.table.keys[1] === "name";
}

export abstract class JSFunction extends Loose {
  constructor(
    /** A special one. */
    shape: Shape,
  ) {
    "use open";
    super(shape);
    this.flags = O.Extensible | O.Callable | O.Lazy;
  }

  abstract ownRealm(): Realm;

  abstract addOwnProperties(): void;

  materialize(): void {
    if ((this.flags & O.Lazy) === 0) return;
    this.flags &= ~O.Lazy;
    if (this.ownShape.count === 0 || this.ownShape.isDict) this.addOwnProperties();
    else this.addOwnPropertiesAhead();
  }

  /** Of those that it has been given meanwhile */
  private addOwnPropertiesAhead(): void {
    "use noinline";
    const before = this.ownShape, values: JS[] = [];
    for (let i = 0; i < before.count; i++) if ((before.flagsAt(i) & P.Watched) === 0) values.push(this.slots[i]);
    if (values.length < before.count) return this.renewShape(), this.addOwnProperties();
    this.reshape(before.isSpecial ? rootShape(before.proto).special() : rootShape(before.proto));
    this.addOwnProperties();
    for (let i = 0; i < before.count; i++) this.append(before.table.keys[i] as Key, values[i], before.flagsAt(i));
  }

  /** It has one by itself. */
  hasPrototype(): boolean {
    return false;
  }

  className(): string {
    return "Function";
  }

  getOwn(key: Key): Prop {
    if (key === "length" || key === "name" || key === "prototype") this.materialize();
    return super.getOwn(key);
  }

  define(key: Key, desc: Desc): boolean {
    this.materialize();
    return super.define(key, desc);
  }

  delete(key: Key): boolean {
    this.materialize();
    if (key === "length" || key === "name") this.renewShape();
    return super.delete(key);
  }

  /** Bun lists the usual ones first, whenever they have been added. */
  ownKeys(): Key[] {
    this.materialize();
    const keys = super.ownKeys();
    const isInOrder = this.shape.deleted === 0 && (this.shape.find("length") === 0 || !(this instanceof Closure || this instanceof BoundFunction));
    if (isInOrder || !conventions.goesByBun || (this instanceof NativeFunction && (this.flags & O.Constructor) !== 0)) return keys;
    const third = this.hasPrototype() ? "prototype" : "name";
    const rank = (key: Key): int => (typeof key === "number" ? 0 : key === "length" ? 1 : key === "name" ? 2 : key === third ? 3 : 4);
    keys.sort((a, b) => rank(a) - rank(b));
    return keys;
  }

  preventExtensions(): boolean {
    this.materialize();
    return super.preventExtensions();
  }
}

/** `newTarget` is undefined for a call. */
export type Native = (self: JS, args: Args, newTarget: JSObject | undefined) => JS;

/** Counts while the first realm is being made. */
export const serials = { next: 0 as u32, areOver: false };
/** Those of the first realm */
export const ofLanguage: NativeFunction[] = [];
let places: Map<u32, int> | null = null;

/** 0 if there is none, negative if there are several */
export function placeOfNative(serial: u32): int {
  if (places === null) {
    places = new Map<u32, int>();
    for (const f of ofLanguage) places.set(f.serial, places.has(f.serial) ? -1 : f.place);
  }
  return places.get(serial) ?? 0;
}

export abstract class Builtin extends JSFunction {
  constructor(
    shape: Shape,
    public realm: Realm,
  ) {
    "use open";
    super(shape);
  }

  ownRealm(): Realm {
    return this.realm;
  }

  /** As `toString` has it */
  ownName(): string {
    return "";
  }

  /** For stack traces */
  frame(): Closure | null {
    return null;
  }
}

export const BRIEF = 202;

/** It takes words, and gives one. */
export abstract class Brief extends Builtin {
  /** `BRIEF`, the number of arguments if all are integers or else 8 more, and 13 for an integer, 26 for a double or 39 for something else as the result. Or 0. */
  kinds: u8 = 0;
  /** Four bits for each argument: 0 for an integer, 1 for a double */
  takes: u16 = 0;

  abstract wordFor(i: u32, v: JS): u64;
  /** The fifth argument and those after it */
  abstract putAside(a: u64, b: u64, c: u64, d: u64): void;
  abstract callBriefly(a: u64, b: u64, c: u64, d: u64): u64;
  abstract resultOf(word: u64): JS;
  abstract forPlaits(): Foreigner | null;
}

export class NativeFunction extends Builtin {
  /** Tells what it does, in all programs. Those that come from the same place in the source have the same. */
  readonly serial: u32;
  /** Not of the host. */
  readonly isOfLanguage: boolean = !serials.areOver;
  /** One more than where it is in `ofLanguage`, or 0 */
  place: u16 = 0;
  /** Of the host, and touches nothing but what it is given. */
  onlyComputes = false;
  /** Only a specializer knows. */
  isApply = false;
  /** See plait/natives.ts. */
  does: u8 = 0;
  /** See native-frames.ts. */
  inTraces: u8 = 0;
  /** What `atHand` has to be asked for the same */
  peeks: Peek = Peek.Nothing;
  /** As a rule. */
  gives: u16 = 0;
  /** That of what `new` makes, once it has been asked for. The `prototype` of a built-in constructor does not change. */
  made: Shape = NO_SHAPE;

  constructor(
    shape: Shape,
    readonly name: string,
    readonly arity: u8,
    readonly body: Native,
  ) {
    super(shape, realm);
    this.serial = originOf(body) || (serials.areOver ? 0 : (serials.next = (serials.next + 1) >>> 0));
    if (!isSpecialized() && imaging.isOn) this.enlist();
    if (!isSpecialized() && !serials.areOver) this.enrol();
    if (outlasting.other !== null && realm === outlasting.realm) this.realm = outlasting.mark ?? realm;
  }

  noteInstanceShape(): void {
    const slot = this.shape.find("prototype"), proto = slot < 0 ? undefined : this.slots[slot];
    if (proto instanceof JSObject && (this.shape.flagsAt(slot) & (P.All | P.Accessor)) === 0) this.made = rootShape(proto);
  }

  private enrol(): void {
    "use noinline";
    this.place = ofLanguage.push(this) & 0xffff;
  }

  private enlist(): void {
    "use noinline";
    natives.push(this);
    this.realm = imaging.elsewhere ?? this.realm;
  }

  ownRealm(): Realm {
    return this.realm === imaging.elsewhere ? realm : this.realm === outlasting.mark ? outlasting.realm! : this.realm;
  }

  private watched(self: JS, args: Args, newTarget: JSObject | undefined): JS {
    "use gate";
    return watchNative(this, self, args.toArray(), newTarget, () => this.body(self, args, newTarget));
  }

  ownName(): string {
    return this.name;
  }

  addOwnProperties(): void {
    this.append("length", this.arity, P.Configurable);
    this.append("name", this.name, P.Configurable);
  }

  private fromOtherRealm(self: JS, args: Args): JS {
    "use noinline";
    return this.realm.era.isGone ? undefined : this.inOwnRealm(self, args, undefined);
  }

  private withOwnHost(self: JS, args: Args, newTarget: JSObject | undefined): JS {
    "use cold";
    const before = realm;
    setRealm(this.ownRealm());
    const result = withHost<JS>(this.realm === outlasting.mark, () => this.body(self, args, newTarget));
    setRealm(before);
    return result;
  }

  private inOwnRealm(self: JS, args: Args, newTarget: JSObject | undefined): JS {
    if (!isSpecialized() && this.realm === imaging.elsewhere) return this.watched(self, args, newTarget);
    if (this.realm === outlasting.mark || this.realm === outlasting.other) return this.withOwnHost(self, args, newTarget);
    const before = realm;
    setRealm(this.realm);
    const result = this.body(self, args, newTarget);
    setRealm(before);
    return result;
  }

  call(self: JS, args: Args): JS {
    return this.realm === realm ? this.body(self, args, undefined) : this.fromOtherRealm(self, args);
  }

  construct(args: Args, newTarget: JSObject): JSObject {
    if ((this.flags & O.Constructor) === 0) notAConstructor(this);
    return this.inOwnRealm(undefined, args, newTarget) as JSObject;
  }
}

/** What a guest has written with `function` */
export class OfOld extends NativeFunction {}

/** That is what stack traces call it. */
export class Anonymous extends NativeFunction {}

/** `instanceof` asks it, and not its `prototype`. It needs a shape of its own. */
export abstract class Discerning extends NativeFunction {
  abstract hasInstance(v: JS): boolean;

  noteInstanceShape(): void {}
}

export function newNative(name: string, arity: u8, body: Own<Native>): NativeFunction {
  return new NativeFunction(realm.functionShape, name, arity, body);
}

/** In a profile, in place of the number of bound arguments. */
export const UNCURRIED = 201;

/** Nobody has looked at its properties. */
export function isAsMade(f: Closure): boolean {
  "use inline";
  return (f.flags & O.Lazy) !== 0 && f.ownShape === realm.functionShape && f.name.length < 65536;
}

function nameOfMoved(code: Code): string {
  "use noinline";
  return host.nameOfMoved(code);
}

/** `f` is as it has been made. */
export function isAsInstalled(f: NativeFunction): boolean {
  "use inline";
  return (f.flags & O.Lazy) !== 0 && f.ownShape === realm.functionShape;
}

export function boundTo(f: JSFunction, self: JS, bound: Fixed<JS>): BoundFunction {
  "use inline";
  return new BoundFunction(f.ownShape, f, self, bound, 0, null);
}

export const NOTHING_BOUND = fixed<JS>(0, undefined);

/** What it binds besides `self` is at `base`. */
export function boundAtOnce(f: Closure, self: JS, base: u32, count: u16): BoundFunction {
  setTop(base + count);
  const bound = fixed<JS>(count, undefined);
  copyRecent(bound, 0, stack, base, count);
  const made = boundTo(f, self, bound);
  setTop(base);
  return made;
}

/** What a bound function has for its length, and the name of what it is bound to */
class Caption {
  constructor(
    readonly arity: number,
    readonly name: string,
  ) {}
}

export class BoundFunction extends Builtin {
  private readonly caption: Caption | null;

  constructor(
    shape: Shape,
    readonly target: JSObject,
    readonly self: JS,
    readonly bound: Fixed<JS>,
    arity: number,
    /** Null if the target is as it has been made, which tells both. */
    name: string | null,
  ) {
    "use inline";
    "use open";
    super(shape, realm);
    this.caption = name === null ? null : new Caption(arity, name);
    this.flags |= target.flags & O.Constructor;
  }

  get targetName(): string {
    return this.caption?.name ?? (this.target instanceof NativeFunction ? this.target.name : (this.target as Closure).nameShown);
  }

  addOwnProperties(): void {
    const all = this.target instanceof Closure ? this.target.code.arity : this.target instanceof NativeFunction ? this.target.arity : 0;
    const arity = this.caption?.arity ?? Math.max(all - this.bound.length, 0);
    this.begin("length", arity, "name", "bound " + this.targetName, P.Configurable);
  }

  ownName(): string {
    return this.targetName;
  }

  /** `Function.prototype.call.bind(method)` */
  isUncurried(): boolean {
    "use inline";
    return this.target === realm.call && this.bound.length === 0;
  }

  private pushed(args: Args): Args {
    const base = reserve(this.bound.length + args.length);
    for (let i = 0; i < this.bound.length; i++) stack[base + i] = this.bound[i];
    copyRecent(stack, base + this.bound.length, stack, args.base, args.length);
    return new Args(base, this.bound.length + args.length);
  }

  call(self: JS, args: Args): JS {
    stackGuard();
    if (this.bound.length === 0) return this.target.call(this.self, args);
    const all = this.pushed(args);
    return finish(this.target, this.self, all.base, all.length);
  }

  construct(args: Args, newTarget: JSObject): JSObject {
    if ((this.flags & O.Constructor) === 0) notAConstructor(this);
    stackGuard();
    const all = this.pushed(args);
    const result = this.target.construct(all, newTarget === this ? this.target : newTarget);
    setTop(all.base);
    return result;
  }
}

/** What a constructor of the host gives where `new` results in a primitive */
export class Bare extends Loose {
  constructor(readonly value: JS) {
    super(realm.objectShape.special());
  }
}

export function bared(made: JSObject): JS {
  "use inline";
  return made instanceof Bare ? made.value : made;
}

/** What few closures have. */
/** Most closures share that of their realm. */
export class Rare {
  /** The shape of the objects that it made last. */
  made: Shape | null = null;
  home: JSObject | null = null;
  above: Shape = NO_SHAPE;
  fields: Closure | null = null;
  name: string | null = null;
  isStandIn = false;
  /** See `wantMaker`. A bit for each number of arguments that it does for */
  maker: Closure | null = null;
  makesWith: u8 = 0;
  madeBlindly: u32 = 0;
  /** Of a generator function: the only generator so far, which does without the `prototype` until somebody asks */
  first: Weak<Loose> | null = null;
  private proto: JSObject | null = null;

  constructor(readonly realm: Realm) {}

  get hasProto(): boolean {
    return this.proto !== null;
  }

  protoOfGenerators(kind: Kind): JSObject {
    const proto = (this.proto ??= new PlainObject(rootShape(kind === Kind.Generator ? this.realm.generatorProto : this.realm.asyncGeneratorProto), 2));
    const first = this.first?.[0];
    this.first = null;
    first?.moveBelow(proto);
    return proto;
  }
}

export function isPart(name: string): boolean {
  return name.startsWith("get ") || name.startsWith("set ");
}

function ownText(o: JSObject, key: Atom): string {
  const slot = o.shape.find(key);
  const v = slot < 0 ? "" : o.slot(slot);
  return typeof v === "string" ? v.slice(0, 1000) : "";
}

export class Closure extends JSFunction {
  private rare: Rare = realm.nothingRare;

  constructor(
    shape: Shape,
    readonly code: Code,
    readonly scope: Scope,
  ) {
    "use inline";
    "use open";
    super(shape);
    if (code.isConstructor) this.flags |= O.Constructor;
  }

  get realm(): Realm {
    "use inline";
    return this.rare.realm;
  }

  ownRealm(): Realm {
    return this.realm;
  }

  ownRare(): Rare {
    if (this.rare === this.realm.nothingRare) this.rare = new Rare(this.realm);
    return this.rare;
  }

  /** Where `super` starts from. */
  get home(): JSObject | null {
    return this.rare.home;
  }

  set home(o: JSObject | null) {
    this.ownRare().home = o;
  }

  /** For a class: what adds the fields to an instance. */
  get fields(): Closure | null {
    "use inline";
    return isSpecialized() && !this.code.hasFields ? null : this.rare.fields;
  }

  set fields(f: Closure | null) {
    this.ownRare().fields = f;
  }

  get name(): string {
    return this.rare.name ?? this.code.name;
  }

  /** What scripts see */
  get nameShown(): string {
    "use inline";
    return this.rare.name ?? (this.code.mayBeMoved ? nameOfMoved(this.code) : this.code.name);
  }

  set name(name: string) {
    this.ownRare().name = name;
  }

  nameByKey(key: Key, prefix: string): void {
    const name = (this.name = functionName(key, prefix)), first = this.code.nameByKey;
    if (first === null) this.code.more().nameByKey = name;
    else if (first !== name) this.nameApart();
  }

  private nameApart(): void {
    if (this.code.isNamedApart || this.code.source.isInternal) return;
    this.code.isNamedApart = true;
    dropPlaitsWith(this.code);
  }

  /** It only says which code is running. */
  get isStandIn(): boolean {
    return this.rare.isStandIn;
  }

  set isStandIn(is: boolean) {
    this.ownRare().isStandIn = is;
  }

  /** Traces tell whether somebody has looked for `name`. */
  private hideName(): void {
    this.append("length", this.code.arity, P.Configurable);
    this.append("name", this.nameShown, P.Configurable | P.Unseen);
    this.flags |= O.Virtual;
  }

  private showName(): void {
    this.flags &= ~O.Virtual;
    const slot = this.shape.find("name");
    if (slot >= 0) this.setFlags(slot, (this.shape.flagsAt(slot) & ~P.Unseen) as u8);
  }

  private lookFor(key: Key): void {
    if (key !== "name") return;
    this.materialize();
    if ((this.flags & O.Virtual) !== 0) this.showName();
  }

  getOwn(key: Key): Prop {
    this.lookFor(key);
    return super.getOwn(key);
  }

  ownKeys(): Key[] {
    this.lookFor("name");
    return super.ownKeys();
  }

  /** What a trace calls it */
  private get bareName(): string {
    const { source, start } = this.code, name = this.code.mayBeMoved ? host.nameOfMoved(this.code) : this.code.name;
    return isPart(name) && !"'\"".includes(source.slice(start, start + 1) || " ") ? name.slice(4) : starred(this.code, name);
  }

  /** What `name` has been set to does not count. */
  get nameInText(): string {
    return ownText(this, "displayName") || this.bareName || (this.code.nameByKey === null ? (this.rare.name ?? "") : "");
  }

  get shownName(): string {
    const bare = this.bareName;
    if ((this.flags & O.Lazy) !== 0) return this.rare.name ?? bare;
    const shown = ownText(this, "displayName");
    if ((this.flags & O.Virtual) !== 0) return shown || bare;
    return (this.code.source.mentionsDisplayNames ? ownText(this, "name") || shown : shown || ownText(this, "name")) || bare;
  }

  addOwnProperties(): void {
    const { kind, source } = this.code;
    if (this.rare.name === null && !source.isInternal && (isPart(this.code.name) || source.mentionsDisplayNames || starred(this.code, this.code.name) !== this.code.name)) this.hideName();
    else this.begin("length", this.code.arity, "name", this.nameShown, P.Configurable);
    if (!this.hasPrototype()) return;
    if (kind !== Kind.Normal) {
      this.append("prototype", this.ownRare().protoOfGenerators(kind), P.Writable);
    } else {
      const proto = new PlainObject(this.realm.objectShape, 4);
      proto.append("constructor", this, P.Hidden);
      this.append("prototype", proto, source.isInternal ? P.Hidden : P.Writable);
    }
  }

  hasPrototype(): boolean {
    const { kind, source, isConstructor, isClass } = this.code;
    if (kind === Kind.Generator || kind === Kind.AsyncGenerator) return !source.isInternal;
    return isConstructor && !isClass && (!source.isInternal || source.isNative);
  }

  call(self: JS, args: Args): JS {
    return this.code.call(this, self, args, undefined, null);
  }

  /** Bundlers give each function the name that it had. */
  define(key: Key, desc: Desc): boolean {
    const name = desc.value;
    if (key === "name" && name !== this.name) this.nameApart();
    const isRenaming = key === "name" && (this.flags & (O.Lazy | O.IsProto)) === O.Lazy && (desc.has & desc.flags) === (desc.has & P.Configurable);
    if (!isRenaming || typeof name !== "string" || this.code.source.mentionsDisplayNames || observing.isClose) {
      this.lookFor(key);
      return super.define(key, desc);
    }
    if (name !== this.name || isPart(name) || this.code.mayBeMoved) this.name = name;
    return true;
  }

  /** `prototype` may move. */
  delete(key: Key): boolean {
    this.lookFor(key);
    if (key === "name") this.nameApart();
    if (this.rare.made !== null) this.rare.made = null;
    return super.delete(key);
  }

  mayPutOffPrototype(): boolean {
    return (this.flags & O.Lazy) !== 0 && this.rare.first === null && !this.rare.hasProto && this.hasPrototype();
  }

  putOffPrototype(generator: Loose): Rare {
    const rare = this.ownRare(), cell = weak<Loose>(1);
    cell[0] = generator;
    rare.first = cell;
    return rare;
  }

  /** The shape for an object that `new` makes with this as `new.target`. */
  instanceShape(): Shape {
    "use inline";
    const made = this.rare.made;
    return made !== null && made.proto === this.slots[2] ? made : this.findInstanceShape();
  }

  /** What `instanceShape` remembers, or `NO_SHAPE`. */
  usualShape(): Shape {
    "use inline";
    const made = this.rare.made;
    return made !== null && made.proto === this.slots[2] ? made : NO_SHAPE;
  }

  /** `given`: the bit for the number of arguments */
  makerFor(given: u16): JS {
    "use inline";
    const it = this.rare.maker;
    return it !== null && (this.rare.makesWith & given) !== 0 && it.code.anyGate !== 0 ? it : undefined;
  }

  /** It derives from nothing that is built in. */
  hasPlainBase(): boolean {
    let above = this.shape.proto;
    for (; above instanceof Closure; above = above.shape.proto) if (above.code.isBase) return true;
    return above === this.realm.objectConstructor;
  }

  /** The shape of an object that would inherit what `super` stands for, or `NO_SHAPE`. */
  superShape(): Shape {
    "use inline";
    const known = this.rare.above;
    if (known.proto === this.rare.home!.shape.proto) return known;
    noteUnusual();
    return this.findSuperShape();
  }

  private findSuperShape(): Shape {
    "use noinline";
    "use repeatable";
    const proto = this.home!.shape.proto;
    return proto instanceof Loose && (proto.flags & O.Exotic) === 0 ? (this.ownRare().above = rootShape(proto)) : NO_SHAPE;
  }

  noteInstanceShape(): void {
    if (this.shape.find("prototype") === 2) this.findInstanceShape();
  }

  /** So that the first object need not grow either. */
  private guessRoom(): void {
    const names = new Set<Key>();
    for (let f: JSObject | null = this; f instanceof Closure; f = f.code.isDerived ? f.shape.proto : null) {
      noteStoresToThis(f.code, names);
      if (f.fields !== null) noteStoresToThis(f.fields!.code, names);
    }
    const all = names.size;
    this.code.hasGuessedRoom = true;
    this.code.room = Math.max(this.code.room, Math.min(all < 16 ? all : all + 2, 64));
  }

  private findInstanceShape(): Shape {
    "use noinline";
    const proto = this.getProp("prototype");
    if (!(proto instanceof JSObject)) return this.realm.objectShape;
    const shape = rootShape(proto);
    if (!this.code.hasGuessedRoom) this.guessRoom();
    if (this.shape.find("prototype") === 2) this.ownRare().made = shape;
    if (this.code.expected !== null) foundAgain(this.code.expected!, shape);
    return shape;
  }

  construct(args: Args, newTarget: JSObject): JSObject {
    const code = this.code;
    if (!code.isConstructor) notAConstructor(this);
    if (code.isDerived) return derivedResult(run(this, undefined, args, newTarget, null), this);
    const self = newTarget instanceof Closure ? madeIndirectly(newTarget.code, newTarget.instanceShape()) : new PlainObject(this.shapeAsked(newTarget), code.room);
    const result = code.isClass ? run(this, self, args, newTarget, null) : this.make(self, args, newTarget);
    if (self.shape.count > code.room) code.room = Math.min(self.shape.count, 64);
    return result instanceof JSObject ? result : self;
  }

  /** It has been entered by then. */
  private shapeAsked(newTarget: JSObject): Shape {
    const depth = vm.depth, at = (depth + 1) & 0xffff;
    if (this.code.pending !== null) compile(this.code, this.code.pending);
    if (at === 0) throwRange("Maximum call stack size exceeded.");
    [frames[at], framePositions[at], framesMaking[at], vm.depth] = [this, 0, Making.Asks, at];
    try {
      return shapeFor(newTarget, r => r.objectShape);
    } catch (thrown) {
      vm.depth = at;
      if (thrown instanceof ErrorObject) thrown.trace ??= captureTrace(undefined);
      throw thrown;
    } finally {
      [framesMaking[at], vm.depth] = [Making.Nothing, depth];
    }
  }

  private make(self: JSObject, args: Args, newTarget: JSObject): JS {
    const at = (vm.depth + 1) & 0xffff;
    framesMaking[at] = Making.Runs;
    try {
      return run(this, self, args, newTarget, null);
    } finally {
      framesMaking[at] = Making.Nothing;
    }
  }
}

/** What a class of the host does instead */
export const symWithoutNew = new JSSymbol("withoutNew");
symWithoutNew.isPrivate = true;

export function callSpecial(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null): JS {
  setRealm(fn.realm);
  const slot = fn.shape.find(symWithoutNew);
  if (slot >= 0) return call0(fn.slot(slot), undefined);
  const name = fn.code.source.showsText ? writtenName(fn.code) : fn.name;
  const e = realm.newError(realm.typeErrorProto, "Cannot call a class constructor " + (name === "" ? "" : name + " ") + "without |new|");
  e.trace = captureTrace(undefined, false, null, 0, false, fn);
  throw e;
}

/** `GetFunctionRealm` */
export function realmOf(f: JSObject): Realm {
  stackGuard();
  if (f instanceof BoundFunction) return realmOf(f.target);
  if (f instanceof JSFunction) return f.ownRealm();
  const target = f.proxyTarget();
  return target === null ? realm : realmOf(target);
}

/** `GetPrototypeFromConstructor`, as the shape of an empty object. */
function shapeByPrototype(newTarget: JSObject): Shape {
  "use noinline";
  if (newTarget instanceof Closure) {
    if (newTarget.usualShape() === NO_SHAPE) newTarget.noteInstanceShape();
    if (newTarget.usualShape() !== NO_SHAPE) return newTarget.usualShape();
  }
  const proto = newTarget.getProp("prototype");
  if (!(proto instanceof JSObject)) return NO_SHAPE;
  const shape = rootShape(proto);
  if (newTarget instanceof NativeFunction) newTarget.noteInstanceShape();
  return shape;
}

export function shapeFor(newTarget: JSObject, fallback: (r: Realm) => Shape): Shape {
  if (newTarget instanceof NativeFunction && newTarget.made !== NO_SHAPE) return newTarget.made;
  const shape = shapeByPrototype(newTarget);
  return shape !== NO_SHAPE ? shape : fallback(realmOf(newTarget));
}

export function resultObject(value: JS, done: boolean): JSObject {
  "use open";
  const o = new PlainObject(realm.iterResultShape, 2).withBadge();
  o.slots[0] = value;
  o.slots[1] = done;
  if (!isProfiled()) o.takeBadge();
  return o;
}

export function objectWith(key: Key, value: JS): JSObject {
  const o = newObject();
  o.append(key, value, P.All);
  return o;
}
