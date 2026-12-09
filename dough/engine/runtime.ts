"use dough";
import { isInside } from "dough";
import { atom, EMPTY, extend, fixed, flat, guessCode, ifNarrowOnce, isInt32, isProfiled, isSameWord, makeRoom, Narrow, textOfUnit, unexpected } from "dough";
import { Node, SyntaxErr } from "../compiler/ast.ts";
import { parse, parseDynamicFunction, parseEval } from "../compiler/parser.ts";
import * as E from "./index.ts";
import { Args, Closure, Code, Iter, JSArray, JSObject, O, P, realm, Scope, ScopeKind, stack, TDZ, throwType, vm } from "./index.ts";
import type { JS, Key } from "./index.ts";

export function bindingNames(): string[] {
  return ["GeneratorFunction", "AsyncFunction", "AsyncGeneratorFunction"];
}

// ── errors ──

function noteThrow(thrown: JS, from: Closure, pc: u32): void {
  "use cold";
  const last = E.lastThrow;
  if (last.value !== thrown) {
    last.from = from;
    last.pc = pc;
  }
  last.value = handlerFor(from.code, pc) < 0 ? thrown : undefined;
}

/** As opposed to what passes an exception on after `finally` */
function isThrowStatement(code: Code, pc: u32): boolean {
  if (pc + 1 >= code.ops.length || E.opAt(code, pc) !== E.Op.Throw) return false;
  return !code.handlers.some((register, i) => (i & 3) === 3 && (register & 0xffff) === code.ops[pc + 1]);
}

function isThrownAgain(fn: Closure | null, pc: u32): boolean {
  if (pc >= E.IN_COPY || E.opAt(fn!.code, pc) !== E.Op.Throw) return E.flight.hasLanded;
  return isThrowStatement(fn!.code, pc);
}

/** Whether nothing has to be told that it has been thrown to a `catch` */
export function landsUnseen(v: JS): boolean {
  "use inline";
  if (E.ending.isOn || E.asyncContext.tellsOwner || E.lastThrow.wanted > 0 || (v instanceof E.ErrorObject && v.trace === null)) return false;
  return (E.flight.hasLanded = true);
}

export function caughtAt(e: unknown, fn: E.Closure, depth: u32, at: u32, isIgnored: boolean): JS {
  "use noinline";
  const thrown = caughtIn(e, fn.realm, fn, depth, at, isIgnored);
  E.nativesCalled[depth & 0xffff] = E.handedAt[depth & 0xffff] = 0;
  return thrown;
}

/** Only copies need not say what they are. */
export function caughtIn(e: unknown, own: E.Realm, fn: E.Closure | null, depth: u32, at: u32, isIgnored: boolean): JS {
  const pc = fn === null ? at : E.outermost(fn.code, at);
  E.setRealm(own);
  E.announce(undefined, undefined);
  vm.depth = depth;
  const thrown = E.asThrown(e);
  if (E.lastThrow.wanted > 0 && pc < E.IN_COPY) noteThrow(thrown, fn!, pc);
  if (E.asyncContext.tellsOwner) E.noteThrown(thrown, pc < E.IN_COPY && isThrowStatement(fn!.code, pc));
  if (isIgnored && E.debugging.by === null && !E.ending.isOn) return thrown;
  if (pc < E.IN_COPY) {
    const was = E.framePositions[depth & 0xffff];
    if (was !== at && pc === at && thrown instanceof E.ErrorObject && E.keepsPlaceToItself(E.opAt(fn!.code, pc))) thrown.trace?.standsAt(fn!, was, pc, depth);
    E.framePositions[depth & 0xffff] = at;
  }
  if (thrown !== E.flight.value || isThrownAgain(fn, pc)) E.beginFlight(thrown, depth);
  E.flight.hasLanded = false;
  if (thrown instanceof E.ErrorObject && thrown.trace === null) {
    thrown.trace = E.captureTrace(undefined, E.couldNotCall(thrown));
    if (thrown.about !== E.About.Nothing) E.referToInnermost(thrown);
  }
  E.debugging.by?.thrown(thrown, depth, pc);
  return thrown;
}

/** What has been thrown by what is at the top of the frames */
export function placed(e: unknown): JS {
  const thrown = E.asThrown(e);
  if (thrown instanceof E.ErrorObject && thrown.trace === null) [thrown.trace, thrown.about] = [E.captureTrace(undefined), E.About.Nothing];
  return thrown;
}

export function handlerFor(code: Code, pc: u32): int {
  "use noinline";
  for (let i = 0; i + 3 < code.handlers.length; i += 4) if (pc >= code.handlers[i] && pc < code.handlers[i + 1]) return i;
  return -1;
}

export function earlyError(kind: u16, message: string): JSObject {
  return realm.newError(kind === 0 ? realm.typeErrorProto : kind === 1 ? realm.referenceErrorProto : realm.syntaxErrorProto, message);
}

export function suppressed(error: JS, earlier: JS): JSObject {
  const e = new E.ErrorObject(E.rootShape(realm.suppressedErrorProto));
  e.append("error", error, P.Hidden);
  e.append("suppressed", earlier, P.Hidden);
  return e;
}

// ── what the instructions leave to others ──

export function negate(v: JS): JS {
  const n = E.toNumeric(v);
  return typeof n === "number" ? -n : (n as E.JSBigInt).negated();
}

export function complement(v: JS): JS {
  const n = E.toNumeric(v);
  return typeof n === "number" ? ~n : E.complementBig(n as E.JSBigInt);
}

export function deleteProperty(v: JS, k: JS, strict: boolean): boolean {
  if (v instanceof E.PlainObject && (v.flags & ~O.Extensible) === 0 && v.ownShape.losesAgain(v, k)) return true;
  const o = E.toObject(v);
  const key = E.toKey(k);
  const done = o.delete(key);
  if (!done && strict) E.notDeleted();
  return done;
}

/** If it has been found there before. */
export function setterAt(base: JS, c: E.Cache): JS {
  "use inline";
  const found = base instanceof E.Loose && base.ownShape === c.own ? base.slots[c.slot] : undefined;
  return found instanceof E.Accessor ? found.setter : undefined;
}

export function setSuper(base: JS, self: JS, k: JS, value: JS, how: u16, c: E.Cache): void {
  "use inline";
  const setter = setterAt(base, c);
  if (!(setter instanceof E.Closure)) return slowSetSuper(base, self, k, value, how, c);
  guessCode(setter, setter.code);
  E.call1(setter, self, value);
}

function slowSetSuper(base: JS, self: JS, k: JS, value: JS, how: u16, c: E.Cache): void {
  "use noinline";
  const o = E.toObject(base);
  const key = E.toKey(k);
  const slot = how >= 2 && (o.flags & (O.Exotic | O.Lazy | O.Virtual)) === 0 ? o.shape.find(key) : -1;
  if (slot >= 0) c.findsIn(o.shape, slot);
  if (!o.set(key, value, self) && (how & 1) !== 0) E.notAssigned(self, key);
}

export function rightOfIn(v: JS): JSObject {
  return v instanceof JSObject ? v : E.rightSideIsNot("an Object", v);
}

export function newPrivateName(name: string, kind: u16, tag: string): E.JSSymbol {
  const s = E.marksLoops() ? E.privateNameFrom(tag, name) : new E.JSSymbol(name);
  s.isPrivate = true;
  s.isPrivateMethod = kind === 1 || kind === 3;
  s.isOfClass = kind === 3;
  s.isPrivateField = kind === 0;
  return s;
}

export function newArrayFrom(args: Args, more: u16 = 0): JSArray {
  "use open";
  const a = E.withRoomFor(args.length + more);
  makeRoom(a.elems, args.length + more);
  for (let i = 0; i < args.length; i++) a.elems.push(stack[args.base + i]);
  return a;
}

export function listOf(array: JS): JS[] {
  return (array as JSArray).elems.map<JS>(e => (e === EMPTY ? undefined : e));
}

function appendFrom(a: JSArray, simple: JSArray, start: u32): void {
  const end = simple.elems.length;
  E.checkRoom(a.elems.length + end);
  makeRoom(a.elems, Math.max(end - start, 0));
  for (let i = start; i < end; i++) a.elems.push(E.orUndefined(simple.elems[i]));
}

export function appendSimple(a: JSArray, simple: JSArray, following: u16): void {
  const first = a.elems.length;
  E.checkRoom(first + simple.elems.length);
  makeRoom(a.elems, simple.elems.length + following);
  a.elems.push(...simple.elems);
  E.closeHoles(a.elems, first, simple.elems);
}

/** One more than the length of a short array, or `VARIES`. */
export function lengthMet(v: JS): u8 {
  return v instanceof JSArray && !v.sparse && v.elems.length <= E.SPARE ? v.elems.length + 1 : VARIES;
}

export const VARIES = 255;

/** It has so many elements, and no holes. */
export function isFull(a: JSArray, count: int): boolean {
  "use inline";
  if (a.elems.length !== count || a.sparse) return false;
  for (let i = 0; i < count; i++) if (a.elems[i] === EMPTY) return false;
  return true;
}

function appendFew(a: JSArray, from: JSArray, start: u16, met: u8, following: u16): void {
  "use inline";
  if (isFull(from, met - 1)) {
    makeRoom(a.elems, met - 1 + following);
    for (let i = start; i < met - 1; i++) a.elems.push(from.elems[i]);
    return;
  }
  unexpected();
  spreadFrom(a, from, start);
}

function spreadFrom(a: JSArray, from: JSArray, start: u16): void {
  "use noinline";
  new ArrayIter(from, start).drain(a);
}

export function spread(a: JSArray, v: JS, met: u8, following: u16): void {
  "use inline";
  if (met !== 0 && v instanceof JSArray && E.iteratesPlainly(v)) return appendFew(a, v, 0, met, following);
  if (met !== 0) unexpected();
  spreadInto(a, v, following);
}

function appendUnits(a: JSArray, units: Narrow, from: int, to: int): void {
  for (let i = from; i < to; i++) a.elems.push(textOfUnit(units.unit(i)));
}

function appendPoints(a: JSArray, s: string): void {
  for (const c of flat(s)) a.elems.push(c);
}

function appendScattered(a: JSArray, from: JSArray): void {
  if (from.length > E.MOST_ELEMENTS) E.throwRange("Out of memory");
  for (let i = 0; i < from.length; i++) {
    const v = E.getIndex(from, i);
    const holes = v === undefined ? from.holesAfter(i, 1, Math.max(from.length - 1 - i, 0)) : 0;
    E.checkRoom(a.elems.length + 1 + holes);
    a.elems.push(v);
    extend(a.elems, a.elems.length + holes, undefined);
    i += holes;
  }
}

function spreadInto(a: JSArray, v: JS, following: u16): void {
  "use noinline";
  E.borrowForWalk(v);
  if (v instanceof JSArray && E.iteratesPlainly(E.readable(v))) return appendSimple(a, E.readable(v), following);
  if (typeof v === "string" && realm.stringIteration.areIntact()) {
    E.checkRoom(a.elems.length + v.length);
    makeRoom(a.elems, v.length + following);
    return ifNarrowOnce<void>(v, (units, begin) => appendUnits(a, units, begin, begin + v.length), () => appendPoints(a, v));
  }
  if (v instanceof E.TypedArray && v.iteratesPlainly()) {
    E.checkRoom(a.elems.length + v.validLength());
    return E.appendElements(a.elems, v, v.length);
  }
  if (v instanceof JSArray && v.goesByShape() && v.shape.proto === realm.arrayProto && v.shape.find(E.symIterator) < 0 && realm.arrayIterationIsPristine()) {
    return appendScattered(a, v);
  }
  if (v instanceof E.JSSet && v.iteratesPlainly()) return v.appendKeys(a, following);
  if (givesItsArguments(v)) return appendArguments(a, v, following);
  iterate(v).drain(a);
}

export function givesItsArguments(v: JS): v is E.ArgumentsObject {
  return v instanceof E.ArgumentsObject && v.isAsMade() && v.slots[1] === realm.arrayValues && realm.iteratorMethods.areIntact();
}

export function appendArguments(a: JSArray, from: E.ArgumentsObject, following: u16): void {
  const count = from.usualLength();
  E.checkRoom(a.elems.length + count);
  makeRoom(a.elems, (count + following) >>> 0);
  for (let i = 0; i < count; i++) a.elems.push(from.slots[i + 2]);
}

export function copyProperties(target: JSObject, source: JS, excluded: Args): void {
  const summary = source instanceof JSObject ? E.summaryOf(source) : null;
  if (summary !== null && (excluded.length === 0 ? summary.copied(source as JSObject, target, false) : summary.copiedBut(excluded, source as JSObject, target))) return;
  E.copyDataProperties(target, source, excluded.toArray().map<Key>(E.toKey));
}

export function newClosure(code: Code, scope: Scope): Closure {
  "use open";
  const made = new Closure(realm.closureShapes[code.kind], code, scope);
  if (code.isSingle) E.noteSole(made);
  return made;
}

export function expectConstructor(v: JS): JSObject {
  if (!E.isConstructor(v)) E.notAConstructor(v);
  return v;
}

/** Returns the prototype. */
export function makeClass(c: Closure, extend: boolean, parent: JS): JSObject {
  let above: JSObject | null = realm.objectProto;
  if (extend && parent === null) {
    above = null;
  } else if (extend) {
    if (!E.isConstructor(parent)) throwType("The superclass is not a constructor.");
    const from = parent;
    const proto = from.getProp("prototype");
    if (!(proto instanceof JSObject) && proto !== null)
      throwType("The value of the superclass's prototype property is not an object or null.");
    above = proto;
    c.setProto(from);
  }
  const made = new E.PlainObject(E.rootShape(above), 4);
  c.materialize();
  c.append("prototype", made, 0);
  made.append("constructor", c, P.Hidden);
  c.home = made;
  return made;
}

export function derivedResult(result: JS, f: E.Closure): JSObject {
  if (result instanceof JSObject) return result;
  const name = E.writtenName(f.code), left = (vm.depth + 1) & 0xffff;
  const e = result === TDZ
    ? realm.newError(realm.referenceErrorProto, "'super()' must be called in derived constructor before accessing |this| or returning non-object.")
    : realm.newError(realm.typeErrorProto, "Cannot return a non-object type in the constructor of a derived class" + (name === "" ? "." : " " + name + "."));
  e.trace = E.captureTrace(undefined, false, null, 0, false, f, E.frames[left] === f ? E.framePositions[left] : 0);
  throw e;
}

function fillArguments(o: E.Loose, args: Args): void {
  o.slots[0] = args.length;
  o.slots[1] = realm.arrayValues;
  for (let i = 0; i < args.length; i++) o.append(i, stack[args.base + i], P.All);
}

function shapeOfArguments(count: int, flags: u8): E.Shape {
  let shape = realm.argumentsShape;
  for (let i = 0; i < count; i++) shape = shape.with(i, P.All);
  shape = shape.with("callee", flags);
  shape.noteSpread();
  return shape;
}

/** The one to begin with if they are to be added one by one */
export function shapeForArguments(count: int, flags: u8): E.Shape {
  "use inline";
  const shapes = realm.argumentsShapes, at = count * 2 + (flags === P.Hidden ? 1 : 0);
  if (at >= shapes.length || E.observing.isClose) return realm.argumentsShape;
  if (shapes[at] === E.NO_SHAPE) shapes[at] = shapeOfArguments(count, flags);
  return shapes[at];
}

function filledWith(o: E.ArgumentsObject, args: Args, callee: JS, flags: u8): JSObject {
  "use inline";
  if (o.ownShape === realm.argumentsShape) {
    fillArguments(o, args);
    o.append("callee", callee, flags);
    return o;
  }
  const slots = o.slots;
  o.asMade = o.ownShape;
  slots[0] = args.length;
  slots[1] = realm.arrayValues;
  E.copyRecent(slots, 2, stack, args.base, args.length);
  slots[args.length + 2] = callee;
  return o;
}

function unmapped(args: Args, callee: JS, flags: u8): JSObject {
  const count = args.length, shape = shapeForArguments(count, flags);
  if (count < 2) return filledWith(new E.UnmappedArguments(shape, 4), args, callee, flags);
  if (count < 4) return filledWith(new E.UnmappedArguments(shape, 6), args, callee, flags);
  return filledWith(new E.UnmappedArguments(shape, Math.min(count, 128) + 3), args, callee, flags);
}

export function argumentsLike(isStrict: boolean, isMapped: boolean, count: int): JSObject {
  const [shape, room] = [shapeForArguments(count, isStrict ? P.Accessor : P.Hidden), (count + 3) >>> 0];
  const like = isMapped ? new E.MappedArguments(shape, room, E.NO_SLOTS, [], 0) : new E.UnmappedArguments(shape, room);
  if (like.ownShape !== realm.argumentsShape) like.asMade = like.ownShape;
  like.slots[0] = count;
  return like;
}

/** `callee`: undefined if it is strict. `scope`: with the parameters, if they are tied. */
export function argumentsFor(callee: JS, scope: JS, args: Args): JSObject {
  if (scope instanceof Scope) return newMappedArguments(args, callee as Closure, scope);
  return callee === undefined ? newArguments(args) : unmapped(args, callee, P.Hidden);
}

export function newArguments(args: Args): JSObject {
  return unmapped(args, realm.refusal, P.Accessor);
}

export function copyOfArguments(args: Args, fn: Closure): JSObject {
  return unmapped(args, fn, P.Hidden);
}

export function argumentsOf(fn: Closure, args: Args): JSObject {
  "use noinline";
  return fn.code.isStrict ? newArguments(args) : copyOfArguments(args, fn);
}

export function slowArgumentAt(args: Args, fn: Closure, key: JS): JS {
  "use noinline";
  if (isInt32(key) && key >= args.length && (!E.epochs.indexedProtos || fn.code.source.isNative)) return undefined;
  return E.slowGetElem(argumentsOf(fn, args), key);
}

/** `f.apply(self, arguments)` */
export function forward(f: JS, self: JS, args: Args): JS {
  "use noinline";
  return E.callWithCopy(E.callee(f), self, args);
}

export function newMappedArguments(args: Args, fn: Closure, scope: Scope): JSObject {
  const [shape, map, count] = [shapeForArguments(args.length, P.Hidden), fn.code.mapToShare(), args.length];
  if (count < 4) return filledWith(new E.MappedArguments(shape, 6, scope.vars, map, count), args, fn, P.Hidden);
  return filledWith(new E.MappedArguments(shape, Math.min(count, 128) + 3, scope.vars, map, count), args, fn, P.Hidden);
}

export function freeze(o: JSObject, alsoValues: boolean): boolean {
  if (E.isOrdinary(o) && o.restrict(alsoValues ? P.Configurable | P.Writable : P.Configurable)) return true;
  if (o instanceof JSArray && (alsoValues || o.isFrozen) && o.freeze()) return true;
  if (alsoValues && E.frozenByNative(o)) return true;
  if (!o.preventExtensions()) return false;
  for (const key of o.ownKeys()) {
    const p = alsoValues ? o.getOwn(key) : null;
    if (p !== null && p.value === EMPTY) continue;
    const has = p !== null && (p.flags & P.Accessor) === 0 ? E.Has.Configurable | E.Has.Writable : E.Has.Configurable;
    o.defineOrThrow(key, new E.Desc(has, 0, undefined, undefined, undefined));
  }
  return true;
}

export function templateObject(site: E.TemplateSite): JS {
  "use inline";
  if (site.made !== undefined) return site.made;
  E.noteUnusual();
  return makeTemplateObject(site);
}

function copyOfData(v: JS): JS {
  if (v instanceof JSArray) {
    const all = v.elems.slice();
    for (let i = 0; i < all.length; i++) all[i] = copyOfData(all[i] as JS);
    return E.newArray(all);
  }
  if (!(v instanceof E.PlainObject)) return v;
  const shape = v.ownShape, made = shape.isDict ? E.newObject() : new E.PlainObject(shape, shape.count).withBadge();
  if (shape.isDict) for (const key of v.ownKeys()) made.create(key, copyOfData(v.getProp(key)));
  else for (let i = 0; i < shape.count; i++) made.slots[i] = copyOfData(v.slots[i]);
  return made;
}

function dataAt(site: E.TemplateSite): JS {
  if (site.model !== undefined) return copyOfData((site.model ??= E.parseJSON(site.cooked[0] as string)));
  site.model = null;
  return E.parseJSON(site.cooked[0] as string);
}

function makeTemplateObject(site: E.TemplateSite): JS {
  "use noinline";
  if (site.raw[0] === null) return dataAt(site);
  const made = E.arrayOf(site.cooked);
  const raw = E.arrayOf(site.raw);
  freeze(raw, true);
  freeze(made, true);
  made.append("raw", raw, 0);
  return (site.made = made);
}

// ── iteration ──

/** Goes over an array without making the objects that the protocol asks for. */
export class ArrayIter extends Iter {
  constructor(
    readonly array: JSArray,
    public index: u32 = 0,
  ) {
    "use open";
    super(array, undefined);
  }

  step(): JS | Empty {
    this.done = true;
    if (this.index >= this.array.length) return EMPTY;
    E.noteSlowStep(this.array);
    const v = E.getIndex(this.array, this.index++);
    this.done = false;
    return v;
  }

  stepPair(count: u16): E.Pair {
    "use open";
    const elems = this.array.elems;
    const v = this.index < elems.length ? elems[this.index] : EMPTY;
    if (v !== EMPTY) {
      this.index++;
      return E.unpack(v, count);
    }
    if (this.index >= elems.length && !this.array.sparse) {
      this.done = true;
      return new E.Pair(EMPTY, undefined);
    }
    E.noteUnusual();
    return super.stepPair(count);
  }

  skip(): boolean {
    return this.step() !== EMPTY;
  }

  drain(into: JSArray): void {
    if (!this.array.isSimple()) return super.drain(into);
    appendFrom(into, this.array, this.index);
    this.done = true;
  }

  close(): void {
    "use open";
    if (!realm.arrayIterationIsPristine() && !isHostRunning()) new Iter(new E.ArrayIterator(this.array, E.Gives.Values, this.index), undefined).close();
  }

  exposed(): Iter {
    "use open";
    return new E.ArrayIterator(this.array, E.Gives.Values).record();
  }
}

class StringIter extends Iter {
  constructor(
    readonly text: string,
    public index: int = 0,
  ) {
    "use open";
    super(realm.stringProto, undefined);
  }

  step(): JS | Empty {
    "use open";
    const i = this.index;
    const s = this.text;
    this.done = i >= s.length;
    if (i >= s.length) return EMPTY;
    const c = s.charCodeAt(i);
    this.index = i + 1;
    if ((c & 0xfc00) !== 0xd800) return textOfUnit(c);
    E.noteUnusual();
    if (s.codePointAt(i)! > 0xffff) this.index = i + 2;
    return s.slice(i, this.index);
  }

  skip(): boolean {
    return this.step() !== EMPTY;
  }

  close(): void {
    "use open";
    if (!realm.stringIteration.areIntact()) new Iter(new E.StringIterator(this.text, this.index), undefined).close();
  }

  exposed(): Iter {
    return E.getIterator(this.text);
  }
}

export class NarrowIter extends Iter {
  constructor(
    readonly text: string,
    private readonly units: Narrow,
    public at: u32,
    readonly end: u32,
  ) {
    "use open";
    super(realm.stringProto, undefined);
  }

  step(): JS | Empty {
    "use open";
    return this.stepOn();
  }

  stepOn(): JS | Empty {
    "use inline";
    const i = this.at;
    this.done = i >= this.end;
    if (i >= this.end) return EMPTY;
    this.at = i + 1;
    return textOfUnit(this.units.unit(i));
  }

  skip(): boolean {
    return this.step() !== EMPTY;
  }

  drain(into: JSArray): void {
    E.checkRoom(into.elems.length + this.end - this.at);
    makeRoom(into.elems, this.end - this.at);
    super.drain(into);
  }

  close(): void {
    "use open";
    if (!realm.stringIteration.areIntact()) new Iter(new E.StringIterator(this.text, this.text.length - this.end + this.at), undefined).close();
  }

  exposed(): Iter {
    return E.getIterator(this.text);
  }
}

function iterateText(s: string): Iter {
  "use inline";
  const narrow = ifNarrowOnce<Iter | null>(s, (units, begin) => new NarrowIter(s, units, begin, begin + s.length), () => null);
  if (narrow !== null) return narrow;
  E.noteUnusual();
  return new StringIter(flat(s));
}

export function newWalker(over: JS, gives: E.Gives): E.KeyedIterator {
  return over instanceof E.Collection ? new E.CollectionIterator(over, gives) : new E.ArrayIterator(over as JSObject, gives);
}

export const OVER_NAMES = 8;
export const FOR_EACH = 9;
export const OVER_PLACES = 10;
export const OVER_SCRIPT = 11;

/** What a plait has not made. See `newStepper` there. */
export function recordAt(over: JS, how: int, at: u32, era: JS): JS {
  if (how === OVER_NAMES) return new NameEnumerator(over as JSObject, era as E.Summary, at);
  if (how === OVER_PLACES) return new PlaceEnumerator(over as JSObject, NO_NAMES, era, at);
  if (how === OVER_SCRIPT) {
    const made = new E.ScriptIter(over as JSObject, era);
    made.done = at !== 0;
    return made;
  }
  if (typeof over === "string") return new StringIter(flat(over), at);
  if (over instanceof E.TypedArray && how === 0) return new TypedIter(over, at);
  if (how === 0) return new ArrayIter(over as JSArray, at);
  const walker = newWalker(over, how === FOR_EACH ? E.Gives.Keys : ((how - 1) as E.Gives));
  if (walker instanceof E.CollectionIterator) walker.moveTo(at, era);
  else (walker as E.ArrayIterator).index = at;
  return how === FOR_EACH ? walker : walker.record();
}

/** The other way round: the array or the text, if it is not done with it. */
export function goneOverBy(it: JS): JS {
  if (!(it instanceof Iter) || it.done) return undefined;
  return it instanceof ArrayIter || it instanceof TypedIter ? it.array : it instanceof StringIter || it instanceof NarrowIter ? it.text : undefined;
}

/** The list that it goes over, or else itself */
export function listBehind(v: JS): JS {
  const it = v instanceof E.NativeIter ? v.source : v;
  return it instanceof ArrayIter || it instanceof E.ArrayIterator ? it.array : v;
}

export const sortOfSteps = (over: JS): u16 => (typeof over === "string" ? 0 : over instanceof JSArray ? 1 : 2);

export function stepsTakenBy(it: JS): i32 {
  if (it instanceof NarrowIter) return (it.text.length - it.end + it.at) | 0;
  return (it instanceof ArrayIter || it instanceof TypedIter || it instanceof StringIter ? it.index : 0) | 0;
}

export function goesOverText(it: JS): it is Iter {
  return it instanceof NarrowIter || it instanceof StringIter;
}

class TypedIter extends Iter {
  constructor(
    readonly array: E.TypedArray,
    public index: u32 = 0,
  ) {
    "use open";
    super(array, undefined);
  }

  step(): JS | Empty {
    "use open";
    this.done = true;
    const i = this.index;
    if (i >= this.array.wholeLength() && i >= this.array.usualLength()) {
      this.array.validLength();
      return EMPTY;
    }
    this.index = i + 1;
    this.done = false;
    return this.array.at(i);
  }

  skip(): boolean {
    return this.step() !== EMPTY;
  }

  close(): void {
    "use open";
    if (!realm.arrayIterationIsPristine()) new Iter(new E.ArrayIterator(this.array, E.Gives.Values, this.index), undefined).close();
  }

  exposed(): Iter {
    return E.iterFrom(this.array, realm.typedValues);
  }
}

function plainly(a: JSArray): JSArray {
  "use noinline";
  "use repeatable";
  return E.readable(a);
}

function staysPacked(a: JSArray): boolean {
  "use noinline";
  "use repeatable";
  return E.isKin(a) && E.isAllDoubles(a) && !E.hasLeft(a) && !E.observing.isOn && a.ownShape === realm.arrayShape && realm.arrayIterationIsPristine();
}

/** For those that say no more than this about what is not iterable */
export function iterateQuietly(v: JS): Iter {
  if (v == null || v instanceof JSArray || v instanceof E.Collection) return iterate(v);
  return E.iterFrom(v, E.callableOr("Type error", E.getV(v, E.symIterator)));
}

export function iterate(v: JS): Iter {
  "use open";
  if (v instanceof JSArray) {
    if (v.sparse && staysPacked(v)) return new ArrayIter(v);
    const all = v.sparse ? plainly(v) : v;
    if (E.iteratesPlainly(all)) return new ArrayIter(all);
  } else if (v instanceof E.NativeIterator) {
    if (v.iteratesPlainly()) return v.record();
  } else if (typeof v === "string") {
    if (realm.stringIteration.areIntact()) return iterateText(v);
  } else if (v instanceof E.Collection) {
    if (v.iteratesPlainly()) return E.collectionIter(v);
  } else if (v instanceof E.TypedArray) {
    if (v.iteratesPlainly()) return v.validLength(), new TypedIter(v);
  }
  E.noteUnusual();
  return iterateOtherwise(v);
}

export function isHostRunning(): boolean {
  return (E.codeInCopy() ?? E.runningFunction()?.code)?.source.isInternal === true;
}

/** What programs do to the prototypes does not disturb the host. */
function iterateOtherwise(v: JS): Iter {
  if (v instanceof JSArray) {
    if (v.isNative && E.isUsualList(v) && realm.arrayIterationIsPristine()) return new ArrayIter(v);
    if (v.shape.proto === realm.arrayProto && v.shape.find(E.symIterator) < 0 && isHostRunning()) return new ArrayIter(v);
  } else if (v instanceof E.Collection) {
    if ((v.shape === realm.mapShape || v.shape === realm.setShape) && isHostRunning()) return E.collectionIter(v);
  } else if (v instanceof E.NativeIterator) {
    if (v.shape === realm.iteratorShapes[v.steps] && isHostRunning()) return v.record();
  } else if (givesItsArguments(v)) return new E.ArrayIterator(v, E.Gives.Values, 0).record();
  return E.getIterator(v);
}

export function restOf(it: Iter): JSArray {
  const rest = E.newArray([]);
  if (!it.done) it.drain(rest);
  return rest;
}

/** For what `PatternIter` made. */
export function iterFor(it: JS, steps: JS): Iter {
  return it instanceof JSArray ? new ArrayIter(it, 0 + (steps as u32)) : (it as Iter);
}

export function slowStepAt(it: JS, i: u16): JS | Empty {
  "use noinline";
  if (it instanceof JSArray) return i < it.length ? E.getIndex(it, i) : EMPTY;
  return it === null ? EMPTY : (it as Iter).step();
}

export function restAt(it: JS, i: u16, met: u8): JSArray {
  "use inline";
  if (met === 0 || !(it instanceof JSArray)) return slowRestAt(it, i);
  const rest = E.newArray([]);
  appendFew(rest, it, i, met, 0);
  return rest;
}

function slowRestAt(it: JS, i: u16): JSArray {
  "use noinline";
  if (it === null) return E.newArray([]);
  return restOf(it instanceof JSArray ? new ArrayIter(it, i) : (it as Iter));
}

/** `for...in` */
export class NameEnumerator {
  constructor(
    protected readonly object: JSObject,
    /** Has all there is to visit. */
    protected summary: E.Summary,
    private at: u32 = 0,
  ) {
    "use open";
  }

  step(): JS | Empty {
    "use inline";
    if (this.object.shape === this.summary.shape && (this.hasMore() || this.endsHere())) return this.stepOn();
    E.noteUnusual();
    return this.nextThatIsLeft();
  }

  isIntact(): boolean {
    "use inline";
    return this.object instanceof E.Loose && this.object.ownShape === this.summary.shape;
  }

  hasMore(): boolean {
    "use inline";
    return this.at < this.summary.names.length;
  }

  stepOn(): JS | Empty {
    "use inline";
    const summary = this.summary;
    if (this.at >= summary.names.length) return EMPTY;
    const name = summary.names[this.at];
    E.enumerated.shape = summary.ifData;
    E.enumerated.name = name as JS;
    E.enumerated.slot = summary.slots[this.at++];
    return name;
  }

  endsHere(): boolean {
    "use inline";
    return this.summary.inherited === null;
  }

  /** What is inherited, or `TDZ` after the last. Undefined if something has changed. */
  stepAbove(): JS {
    const inherited = this.summary.inherited;
    if (inherited !== null && this.isIntact()) (this.summary = inherited), (this.at = 0);
    if (this.summary.shape !== E.NO_SHAPE || !this.summary.holdsFor(this.object)) return undefined;
    return this.hasMore() ? (this.summary.names[this.at++] as JS) : TDZ;
  }

  /** The slot that `o` has for the key, if that is the name that came last, or -1. */
  slotFor(o: JSObject, key: JS): int {
    "use inline";
    const summary = this.summary;
    const last = this.at - 1;
    return o.shape === summary.ifData && last >= 0 && isSameWord(summary.names[last], key) ? summary.slots[last] : -1;
  }

  protected nextThatIsLeft(): JS | Empty {
    "use noinline";
    for (;;) {
      const summary = this.summary, isOwn = summary.shape !== E.NO_SHAPE;
      while (this.at < summary.names.length) {
        const name = summary.names[this.at++] as string;
        if ((!isOwn && summary.holdsFor(this.object)) || isListed(this.object, E.keyOfString(name))) return name;
      }
      if (summary.inherited === null) return EMPTY;
      this.summary = summary.inherited;
      this.at = 0;
    }
  }
}

const NOT_YET = new E.Summary(E.NO_SHAPE), NO_NAMES = new E.Summary(E.NO_SHAPE);

/** The elements come first. */
class PlaceEnumerator extends NameEnumerator {
  private readonly end: u32;

  /** `by`: their places, or where they end if they follow each other */
  constructor(
    object: JSObject,
    private readonly names: E.Summary,
    private readonly by: JS,
    private next: u32,
  ) {
    super(object, NOT_YET);
    this.end = by instanceof JSArray ? by.elems.length : (by as i32) >>> 0;
  }

  private get place(): i32 {
    return this.by instanceof JSArray ? (this.by.elems[this.next] as i32) : this.next | 0;
  }

  private isThere(i: i32): boolean {
    const all = E.elementsOf(this.object);
    return all !== null && isInside(i, all.elems.length) && all.elems[i] !== EMPTY;
  }

  stepAbove(): JS {
    if (this.summary !== NOT_YET) return super.stepAbove();
    if (this.next < this.end) {
      const i = this.place;
      return this.isThere(i) ? (this.next++, String(i)) : undefined;
    }
    if (this.names === NO_NAMES) return TDZ;
    this.summary = this.names;
    if (this.isIntact() && this.hasMore()) return this.stepOn() as JS;
    return this.isIntact() && this.endsHere() ? TDZ : super.stepAbove();
  }

  protected nextThatIsLeft(): JS | Empty {
    if (this.summary !== NOT_YET) return super.nextThatIsLeft();
    while (this.next < this.end) {
      const i = this.place;
      this.next++;
      if (this.isThere(i) || isListed(this.object, i as Key)) return String(i);
    }
    this.summary = this.names;
    return this.step();
  }
}

function placesAndNames(o: JSObject): NameEnumerator | undefined {
  "use noinline";
  const all = E.elementsOf(o), names = all === null ? null : E.namesBeside(o);
  if (all === null || names === null || !names.knowsInherited()) return undefined;
  if (all === o && names.inherited?.names.includes("length") === true) return undefined;
  const first = E.firstInRow(all);
  return new PlaceEnumerator(o, names, first < 0 ? E.placesIn(all) : E.endOf(all.elems), Math.max(first, 0) >>> 0);
}

export function getListed(o: JS, key: JS, lister: JS): JS {
  "use inline";
  if (o instanceof JSObject && lister instanceof NameEnumerator) {
    const slot = lister.slotFor(o, key);
    if (slot >= 0) return o.slot(slot);
  }
  return E.getElem(o, key, E.Met.Name, 0);
}

export function stillLists(known: E.Summary, o: JSObject): boolean {
  "use inline";
  return known.checkedAt === E.epochs.protos && (o.flags & (O.Exotic | O.Virtual | O.Lazy)) === 0;
}

function namesOf(o: JSObject): E.Summary | null {
  "use inline";
  const known = o.shape.summary;
  return known !== null && stillLists(known, o) ? known : findNames(o);
}

export function findNames(o: JSObject): E.Summary | null {
  "use noinline";
  "use repeatable";
  const summary = E.summaryOf(o);
  return summary !== null && summary.knowsInherited() ? summary : null;
}

/** If that takes no script */
export function enumerateQuietly(v: JS): NameEnumerator | undefined {
  "use inline";
  const summary = v instanceof E.Loose ? namesOf(v) : null;
  return summary !== null ? new NameEnumerator(v as E.Loose, summary) : v instanceof E.Loose ? placesAndNames(v) : undefined;
}

export function enumerate(v: JS): NameEnumerator | Enumerator {
  "use open";
  const o = v instanceof JSObject ? v : v == null ? null : E.toObject(v);
  const summary = o === null ? null : namesOf(o);
  if (o !== null && summary !== null) return new NameEnumerator(o, summary);
  E.noteUnusual();
  return (o === null ? undefined : placesAndNames(o)) ?? new Enumerator(o);
}

/** Proxies can make the chain endless. */
function aboveOf(o: JSObject, level: int): JSObject | null {
  if (level > 100000 && o.hidesProto()) E.throwRange("Maximum call stack size exceeded.");
  return o.getProto();
}

export class Enumerator {
  private readonly keys: Key[];
  private at = 0;

  constructor(private readonly object: JSObject | null) {
    this.keys = object === null ? [] : object.ownKeys();
    let seen: Gc<Set<Key>> | null = null;
    for (let o = object?.getProto() ?? null, level = 1; o !== null && !E.inheritsNothingEnumerable(o); o = aboveOf(o, level++)) {
      seen ??= new Set<Key>(this.keys);
      for (const key of o.ownKeys()) {
        if (!seen.has(key)) this.keys.push(key);
        seen.add(key);
      }
    }
  }

  step(): JS | Empty {
    while (this.at < this.keys.length) {
      const key = this.keys[this.at++];
      if (!(key instanceof E.JSSymbol) && isListed(this.object, key)) return E.keyToValue(key);
    }
    return EMPTY;
  }
}

function isListed(from: JSObject | null, key: Key): boolean {
  for (let o = from, level = 0; o !== null; o = aboveOf(o, level++)) {
    const found = o.getOwn(key);
    if (found.value !== EMPTY) return (found.flags & P.Enumerable) !== 0;
  }
  return false;
}

export class Disposable {
  constructor(
    readonly value: JS,
    readonly method: JS,
    readonly awaits: boolean,
  ) {}
}

function methodToDispose(v: JSObject, isAsync: boolean): JS {
  const f = v.getProp(isAsync ? E.symAsyncDispose : E.symDispose) ?? undefined;
  if (f !== undefined && !E.isCallable(f)) throwType((isAsync ? "@@asyncDispose" : "@@dispose") + " must be callable");
  return f;
}

function toDispose(v: JS): JSObject {
  return E.objectOr("Disposable value must be an object, null, or undefined", v);
}

export function disposeMethod(v: JS): JS {
  return v == null ? undefined : (methodToDispose(toDispose(v), false) ?? throwType("@@dispose must not be undefined or null"));
}

function asyncDisposeMethod(v: JSObject): JS {
  const method = methodToDispose(v, true);
  if (method !== undefined) return method;
  const sync = methodToDispose(v, false);
  if (sync === undefined) return undefined;
  return E.newNative("", 0, self => {
    const promise = E.newPromise();
    E.attempt(
      () => {
        E.call0(sync, self);
        promise.resolve(undefined);
      },
      thrown => promise.reject(thrown),
    );
    return promise;
  });
}

export class Disposer {
  readonly items: Disposable[] = [];
  private awaited = false;
  private owesAwait = false;
  private hasNull = false;

  add(v: JS, isAsync: boolean): void {
    if (v == null) {
      if (isAsync) this.items.push(new Disposable(undefined, undefined, true));
      this.hasNull ||= isAsync;
      return;
    }
    const method = isAsync ? asyncDisposeMethod(toDispose(v)) : disposeMethod(v);
    if (method === undefined) throwType("@@asyncDispose and @@dispose must not be undefined or null");
    this.items.push(new Disposable(v, method, isAsync));
  }

  /** Nothing is waited for if the method throws. */
  private notingAwait(resource: Disposable): Disposable {
    const method = E.newNative("", 0, () => {
      const result = E.call0(resource.method, resource.value);
      this.awaited = true;
      return result;
    });
    return new Disposable(undefined, method, true);
  }

  /** `await using x = null` waits once, unless something else does. */
  take(): Disposable | undefined {
    for (;;) {
      const next = this.items.at(-1);
      if (this.owesAwait && !this.awaited && (next === undefined || !next.awaits)) {
        this.owesAwait = false;
        return new Disposable(undefined, undefined, true);
      }
      this.items.pop();
      if (next === undefined) return next;
      if (next.method !== undefined) return next.awaits && this.hasNull ? this.notingAwait(next) : next;
      this.owesAwait = true;
    }
  }
}

// ── scripts and eval ──

export function tryParsing<T>(parse: () => T): T | SyntaxErr {
  try {
    return parse();
  } catch (e) {
    if (!(e instanceof SyntaxErr)) throw e;
    return e;
  }
}

/** `file`: what `stack` calls a text that a script has handed over */
export function syntaxError(e: SyntaxErr, source: E.Source, file: string | null = null): E.ErrorObject {
  const error = realm.newError(realm.syntaxErrorProto, e.message);
  if (file !== null && E.conventions.errorsOwnStacks) {
    error.unparsed = new E.Location(file, 0 + (Number(E.lineAndColumn(source, e.pos).split(":")[0]) as int), 0);
    error.trace = E.captureTrace(undefined);
    E.attempt<JS>(
      () => error.hasOwn("stack"),
      () => undefined,
    );
    return error;
  }
  error.unparsed = null;
  const trace = new E.Trace("\n    at " + source.path + ":" + E.lineAndColumn(source, e.pos), E.NO_SLOTS, 0);
  trace.source = source;
  trace.position = e.pos;
  error.trace = trace;
  return error;
}

export function parsed(parse: () => E.FuncInfo, source: E.Source, file: string | null = null): E.FuncInfo {
  const f = tryParsing(parse);
  if (f instanceof SyntaxErr) throw syntaxError(f, source, file);
  return f;
}

function alreadyDeclared(name: string, how: string = ""): never {
  E.throwSyntax("Can't create duplicate variable" + how + ": '" + name + "'");
}

const WHY_NO_FUNCTION = "property must be either configurable or both writable and enumerable";

function canDeclareFunction(name: Atom): boolean {
  const p = (realm.variables ?? realm.global).getOwn(name);
  if (p.value === EMPTY) return realm.global.isExtensible();
  return (p.flags & P.Configurable) !== 0 || (p.flags & (P.Writable | P.Enumerable)) === (P.Writable | P.Enumerable);
}

function checkGlobalVars(f: E.FuncInfo): void {
  for (const name of f.outside.varNames) if (realm.lexicals.hasOwn(atom(name))) alreadyDeclared(name, f.role === E.Role.Eval ? " in eval" : "");
  const functions = f.scope.functions.map(fn => fn.str);
  for (const name of functions)
    if (!canDeclareFunction(atom(name))) throwType("Can't declare global function '" + name + "': " + WHY_NO_FUNCTION);
  for (const name of f.outside.varNames) {
    if (!(realm.variables ?? realm.global).hasOwn(atom(name)) && !realm.global.isExtensible())
      throwType("Can't declare global variable '" + name + "': global object must be extensible");
  }
}

function createGlobalVars(f: E.FuncInfo, flags: u8): void {
  const functions = f.scope.functions.map(fn => fn.str);
  const on = realm.variables ?? realm.global;
  const declare = (name: Atom): void => {
    if (!on.hasOwn(name) && on.isExtensible()) on.defineOrThrow(name, E.dataDesc(undefined, flags));
  };
  for (const name of f.outside.blockFunctionNames) if (!realm.lexicals.hasOwn(atom(name))) declare(atom(name));
  for (const name of functions) declare(atom(name));
  for (const name of f.outside.varNames) declare(atom(name));
}

export function start(f: E.FuncInfo, scope: Scope, self: JS): JS {
  f.code.isStrict = f.isStrict;
  return startCode(f.code, scope, self);
}

export function startCode(code: E.Code, scope: Scope, self: JS): JS {
  return E.run(newClosure(code, scope), self, new Args(vm.top, 0), undefined, null);
}

export function checkScript(text: string, path: string): E.FuncInfo {
  const origin = new E.Origin(new E.Source(path, text), 0);
  return parsed(() => E.analyze(parse(origin.text), E.Role.Script, origin, null), origin.source);
}

export function evaluateScript(text: string, path: string): JS {
  return runScript(checkScript(text, path));
}

export function runScript(f: E.FuncInfo, around: Scope = realm.globalScope, self: JS = realm.global): JS {
  for (const v of f.outside.lexicals) {
    const p = realm.global.getOwn(atom(v.name));
    if (realm.lexicals.hasOwn(atom(v.name))) alreadyDeclared(v.name);
    if (p.value !== EMPTY && (p.flags & P.Configurable) === 0) alreadyDeclared(v.name, " that shadows a global property");
  }
  checkGlobalVars(f);
  for (const v of f.outside.lexicals) realm.lexicals.append(atom(v.name), TDZ, v.kind === E.BindingKind.Const ? 0 : P.Writable);
  for (const v of f.outside.lexicals) E.forgetKey(atom(v.name));
  if (f.outside.lexicals.length > 0) realm.global.renewShape();
  if ((realm.global.flags & E.O.Promised) !== 0) for (const v of f.outside.lexicals) E.promiseBroken(realm.global, atom(v.name));
  createGlobalVars(f, P.Writable | P.Enumerable);
  f.code.isStrict = f.isStrict;
  return startCode(E.writing.readBack(f), around, self);
}

function varScopeOf(from: Scope): Scope {
  let s = from;
  while (s.info.kind !== ScopeKind.EvalVars && s.info.kind !== ScopeKind.Global) s = s.parent!;
  return s;
}

/** A lexical declaration of `name` lies on the way to where `var` goes. */
function isBlocked(from: Scope, name: Atom, byCatch: boolean): boolean {
  for (let s = from; s.info.kind !== ScopeKind.Global; s = s.parent!) {
    const i = s.info.names.indexOf(name);
    const kind = i < 0 ? E.BindingKind.FunctionName : s.info.kinds[i];
    if (kind === E.BindingKind.Let || kind === E.BindingKind.Const || (byCatch && kind === E.BindingKind.CatchParameter)) return true;
    if (s.info.kind === ScopeKind.EvalVars) return s.info.isParameters && kind === E.BindingKind.Var;
  }
  return realm.lexicals.hasOwn(name);
}

function addedVariables(s: Scope): JSObject {
  const o = s.vars[0];
  if (o instanceof JSObject) return o;
  E.breakPromise(E.ADDED);
  E.dropPlaits("an eval adds a variable");
  return (s.vars[0] = new E.EvalVariables(E.rootShape(null)));
}

function ownsVariable(s: Scope, name: Atom): int {
  const i = s.info.names.indexOf(name);
  return i >= 0 && s.info.kinds[i] !== E.BindingKind.FunctionName ? i : -1;
}

export function setDeclared(from: Scope, name: Atom, value: JS, fromBlock: boolean, code: Code): void {
  const s = varScopeOf(from);
  if (fromBlock && code.blocked.includes(name)) return;
  if (s.info.kind === ScopeKind.EvalVars) {
    const i = ownsVariable(s, name);
    if (i >= 0) E.variableChanges(s.vars, i);
    if (i >= 0) E.noteChanging(s.info, i);
    if (i >= 0) s.vars[i] = value;
    else addedVariables(s).create(name, value);
    return;
  }
  const on = realm.variables ?? realm.global;
  if (!fromBlock && (on.getOwn(name).flags & P.Configurable) !== 0) {
    on.defineOrThrow(name, E.dataDesc(value, code.isEval ? P.All : P.Writable | P.Enumerable));
  }
  realm.global.set(name, value, realm.global);
}

function declareEvalVars(f: E.FuncInfo, scope: Scope): void {
  for (const name of f.outside.varNames) if (isBlocked(scope, atom(name), false)) alreadyDeclared(name, " in eval");
  for (const name of f.outside.blockFunctionNames) if (isBlocked(scope, atom(name), false)) f.code.more().blocked.push(atom(name));
  const s = varScopeOf(scope);
  if (s.info.kind === ScopeKind.Global) {
    checkGlobalVars(f);
    return createGlobalVars(f, P.All);
  }
  for (const name of [...f.outside.blockFunctionNames, ...f.outside.varNames]) {
    const key = atom(name);
    if (!f.code.blocked.includes(key) && ownsVariable(s, key) < 0 && !addedVariables(s).hasOwn(key))
      addedVariables(s).create(key, undefined);
  }
}

function notFromStrings(): never {
  throw realm.newError(realm.evalErrorProto, "Code generation from strings disallowed for this context");
}

export function expectPermission(): void {
  if (!realm.compilesStrings) notFromStrings();
}

/** 1: no `eval` and no `new Function`, 2: no other way from a string to code either */
export const strictness = { level: 0 };

export function expectLenience(): void {
  if (strictness.level === 2) notFromStrings();
}

/** For what the code that is running makes up. */
function madeUp(text: string): E.Origin {
  const from = E.runningFunction()?.code.source;
  const base = from?.base ?? "";
  const source = new E.Source(base.startsWith("file:") ? base : base.startsWith("/") ? E.host.urlOf(base) : "file:///" + base, text, base);
  source.isAsWritten = true;
  source.isWatched = from?.isWatched === true;
  source.importer = from === undefined || from.isInternal ? realm.importer : from.importer;
  return new E.Origin(source, 0);
}

export function findAlias(f: E.FuncInfo): E.FuncInfo {
  const { text, source } = f.origin;
  for (const at of text.directives) {
    if (text.units.slice(at + 3, at + 14) !== " sourceURL=") continue;
    const end = text.units.flat.text.indexOf("\n", at), name = text.units.slice(at + 14, end < 0 ? text.length : end).trim();
    source.alias = [" ", "\t", '"', "'"].some(c => name.includes(c)) ? "" : name;
  }
  return f;
}

export function analyzeEval(origin: E.Origin, outer: E.StaticScope | null): E.FuncInfo {
  const has = (bit: int): boolean => (origin.source.context & bit) !== 0;
  const program = (): Node => parseEval(origin.text, has(1), has(2), has(4), has(8), has(16));
  const f = tryParsing(() => E.analyze(program(), E.Role.Eval, origin, outer));
  if (f instanceof SyntaxErr) return E.throwSyntax(f.message);
  f.code.isEval = true;
  return f;
}

export class Evaluated {
  constructor(
    readonly f: E.FuncInfo,
    readonly pc: int,
    readonly realm: E.Realm,
  ) {}
}

const MOST_REMEMBERED = 1000;
const LONGEST_REMEMBERED = 8192;

/** The same text in the same place is compiled once, unless each time has to have templates of its own. */
function remember(caller: Code, text: string, pc: int, f: E.FuncInfo): void {
  if (f.outside.varNames.size + f.outside.blockFunctionNames.size > 0 || text.length > LONGEST_REMEMBERED || text.includes("`")) return;
  const all = (caller.more().evaluated ??= new Map<string, Evaluated>());
  if (all.size < MOST_REMEMBERED) all.set(text, new Evaluated(f, pc, realm));
}

/** `pc` is where `caller` calls eval directly, or -1. */
export function evaluate(text: string, scope: Scope, context: u16, caller: Code | undefined, pc: int): JS {
  expectPermission();
  const known = caller?.evaluated?.get(text);
  if (known?.pc === pc && known.realm === realm) return start(known.f, scope, realm.global);
  const origin = madeUp(text);
  origin.source.context = context;
  if (pc >= 0) origin.source.registry = caller?.source.registry ?? null;
  if (E.marksLoops()) origin.source.site = pc < 0 ? E.GLOBALLY : E.siteOf(caller!, pc);
  const f = findAlias(analyzeEval(origin, E.staticScopes(scope)));
  if (!f.isStrict) declareEvalVars(f, scope);
  if (caller !== undefined) remember(caller, text, pc, f);
  return start(f, scope, realm.global);
}

export function callEval(f: JS, self: JS, values: JS[], scope: Scope, context: u16, caller: Code, pc: u32): JS {
  if (f !== realm.eval) return E.callWith(E.callee(f), self, values);
  const text = values.length > 0 ? values[0] : undefined;
  return typeof text === "string" ? evaluate(text, scope, context, caller, pc) : text;
}

/** `CreateDynamicFunction` */
export function analyzeFunction(origin: E.Origin): E.FuncInfo {
  const analyzed = (): E.FuncInfo => {
    const program = parseDynamicFunction(origin.text, origin.source.head);
    program.list[0].a!.str = "";
    const f = E.analyze(program, E.Role.Script, origin, null);
    f.runsOnce = false;
    return f;
  };
  return parsed(analyzed, origin.source, "");
}

const created = new Map<string, Evaluated>();
/** Most texts do not come again. */
const seenOnce = new Set<string>();
E.asCache(() => (created.clear(), seenOnce.clear()));

function dynamicFunction(head: string, body: string): E.FuncInfo {
  const text = head + ") {\n" + body + "\n})";
  const known = created.get(text);
  const from = E.runningFunction()?.code.source;
  if (known?.pc === head.length && known.realm === realm && known.f.origin.source.base === (from?.base ?? "") && known.f.origin.source.importer === from?.importer) return known.f;
  const origin = madeUp(text);
  origin.source.head = head.length;
  const f = findAlias(analyzeFunction(origin));
  if (text.length >= 65536 || text.includes("`")) return f;
  if (created.size === MOST_REMEMBERED) created.clear();
  if (seenOnce.size === MOST_REMEMBERED) seenOnce.clear();
  if (known !== undefined || seenOnce.delete(text)) created.set(text, new Evaluated(f, head.length, realm));
  else seenOnce.add(text);
  return f;
}

export function createFunction(prefix: string, kind: E.Kind, args: Args, newTarget: JSObject): JSObject {
  const parts = args.toArray().map(E.toStr);
  if (parts.reduce<int>((sum, p) => sum + p.length + 1, 64) > E.MAX_STRING_LENGTH) E.throwRange("Out of memory");
  const body = parts.pop() ?? "";
  const params = parts.join(",");
  const head = "(" + prefix + " anonymous(" + params + "\n";
  expectPermission();
  const f = dynamicFunction(head, body);
  const shape = E.shapeFor(newTarget, r => r.closureShapes[kind]);
  const made = start(f, realm.globalScope, realm.global) as Closure;
  if (!made.code.isSingle) E.noteSole(made);
  made.name = "anonymous";
  made.setProto(shape.proto);
  return made;
}

export function isHTMLDDA(o: JSObject): boolean {
  return (o.flags & O.HTMLDDA) !== 0;
}
