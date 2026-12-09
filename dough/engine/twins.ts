"use dough";
import { EMPTY, isInside, isInt32, isProfiled, isUsual, makeRoom } from "dough";
import { parseEval } from "../compiler/parser.ts";
import { analyze, Closure, Code, compile, Kept, Kind, Collection, CollectionIterator, createIndex, createLike, createLikeArray, getV, Gives, isKeyIn, isPacked, newListForCaller } from "./index.ts";
import { JSArray, JSMap, JSObject, keyOfString, NativeFunction, newArrayOfLength, Origin, putSorted, realm, Role } from "./index.ts";
import { isOrdinary, iteratesPlainly, lengthOf, NativeIterator, newArray, Source, symIterator, throwType, toSort, TypedArray } from "./index.ts";
import { BoundFunction, isBrief, JSPromise, MOST_ELEMENTS, Reject, rejectForThrow, Resolve } from "./index.ts";
import { Born, DoubleArray, epochs, expectKeys, GeneratorObject, Holds, isArray, Met, O, packedIfWanted, noteKeys, putByKeys, takeKeys } from "./index.ts";
import type { JS } from "./index.ts";

const isBefore = (x: string, y: string): string => "((r = $call(f, void 0, " + x + ", " + y + ")) === false || +r < 0)";

const insertFrom = (first: string): string =>
  "{ for (v = a[k], i = " + first + ", j = k; i < j; ) if (((m = (i + j) >>> 1), " + isBefore("v", "a[m]") + ")) j = m; else i = m + 1;" +
  "  for (j = k; j > i; j--) a[j] = a[j - 1]; a[i] = v }";

/** It asks what `$sort` in lib/sort.ts asks. The run from `e` on ends at `k`. */
const RUN =
  "for (k = e + 1, p = 0; p < 2; p++) {" +
  "  for (d = false, i = k; k < n && n > 7; k++) if (" + isBefore("a[k]", "a[k - 1]") + " !== d) { if (p > 0 || k > i) break; d = true }" +
  "  if (d) for (i = e, j = k - 1; i < j; i++, j--) (v = a[i]), (a[i] = a[j]), (a[j] = v);" +
  "  if (p === 0 && k - e <= 8) for (h = e + 64 < n ? e + 64 : n; k < h; k++)" + insertFrom("e") + "}";

/** From `q` up to `z` in `u`, which is `b` if `o`. The place is `l` in the end. */
const GALLOP =
  "for (l = q, h = z, w = 0; l < h; ) {" +
  "  m = w < 0 ? (l + h) >>> 1 : p === 1 ? z - 1 - w : q + w; x = u[m];" +
  "  if ((d = " + isBefore("o ? v : x", "o ? x : v") + " !== o)) l = m + 1; else h = m;" +
  "  if (w >= 0) w = d === (p === 1) || 2 * w + 1 >= z - q ? -1 : 2 * w + 1 }";

/** Of the runs at `y`, which goes to `b`, and at `s`, up to `end`. `p` is 0 and 1 for what stays in front and behind, then 2 and 3 in turn while it gallops. */
const MERGE =
  "for (i = y; i < s; i++) b[i] = a[i];" +
  "for (i = at = y, j = s, end = e, p = isPlain ? 2 : 0, ls = rs = 0; i < s && j < end; p = p === 3 ? 2 : p + 1) {" +
  "  if (p === 2 && ls < 7 && rs < 7) {" +
  "    if (won) g++;" +
  "    for (ls = rs = 0; (ls | rs) < g && i < s && j < end; ) if (" + isBefore("a[j]", "b[i]") + ") (a[at++] = a[j++]), rs++, (ls = 0); else (a[at++] = b[i++]), ls++, (rs = 0);" +
  "    if (i === s || j === end) break; won = true; g++ }" +
  "  if (p === 2 && g > 1) g--;" +
  "  if ((o = (p & 1) === 0)) (u = b), (q = i), (z = s), (v = a[j]); else (u = a), (q = j), (z = end), (v = b[p === 1 ? s - 1 : i]);" +
  GALLOP +
  "  if (p === 0) i = at = l; else if (p === 1) end = l;" +
  "  else if (o) { for (ls = l - i; i < l; ) a[at++] = b[i++]; if (i < s) a[at++] = a[j++] }" +
  "  else { for (rs = l - j; j < l; ) a[at++] = a[j++]; if (j < end) a[at++] = b[i++] } }" +
  "while (i < s) a[at++] = b[i++];";

const SORT =
  "var a = $toSort(this, f), n = a.length, i, j, k, l, h, m, p, r, d, v;" +
  "if (n > 2 && $hasKeys(f, a)) { for (i = 0; i <= n; i += 2) $call(f, void 0, a[i < n ? i : i - 1], a[i + 1 < n ? i + 1 : 0]), $takeKeys(f, i);" +
  "  if ($sortByKeys(this, a)) return this }" +
  "for (var s = 0, e = 0, t = 0, g = 7, b, runs, isPlain, depth, y, at, end, ls, rs, won, o, u, q, z, w, x; e < n || t > 0; e = k) {" +
  "  depth = 0; if (e < n) {" + RUN +
  "    if (e === 0) { if (k === n) break; b = $copy(a); runs = $array(0); if ((isPlain = $isTyped(this))) g = n; continue }" +
  "    for (i = s + e, j = e + k, depth = 1; i >= n || j < n; depth++) { if (i >= n) (i -= n), (j -= n); i *= 2; j *= 2 } }" +
  "  for (; t > 0 && runs[t - 1] > depth; s = y) { y = runs[(t -= 2)]; won = false;" + MERGE + "}" +
  "  if (e === n) break; $define(runs, t++, s); $define(runs, t++, depth); s = e }";

const TYPED_FROM =
  "if ($isTyped(this)) { var l = $isPlain(o) ? o : [...o], m = $lengthOf(l), b = new this(m);" +
  "  for (var k = 0; k < m; k++) b[k] = $call(f, t, $isBare(l) ? void 0 : l[k], k); return b }";

/** Built-in methods as scripts. Each call gets a copy, which is compiled together with its caller and the callback. See `callsTwin`. */
const TWINS = new Map<string, string>([
  ["forEach", "(f, t) { if ($isKeyed(this)) { for (var e = $entries(this); $goesOn(e); ) $call(f, t, $lastValue(e), $lastKey(e), this); return } for (var i = 0, n = this.length; i < n; i++) if ($has(this, i)) $call(f, t, this[i], i, this) }"],
  ["some", "(f, t) { for (var i = 0, n = this.length; i < n; i++) if ($has(this, i) && $call(f, t, this[i], i, this)) return true; return false }"],
  ["every", "(f, t) { for (var i = 0, n = this.length; i < n; i++) if ($has(this, i) && !$call(f, t, this[i], i, this)) return false; return true }"],
  ["find", "(f, t) { for (var i = 0, n = this.length; i < n; i++) { var v = this[i]; if ($call(f, t, v, i, this)) return v } }"],
  ["findIndex", "(f, t) { for (var i = 0, n = this.length; i < n; i++) if ($call(f, t, this[i], i, this)) return i; return -1 }"],
  ["findLast", "(f, t) { for (var i = this.length - 1; i >= 0; i--) { var v = this[i]; if ($call(f, t, v, i, this)) return v } }"],
  ["findLastIndex", "(f, t) { for (var i = this.length - 1; i >= 0; i--) if ($call(f, t, this[i], i, this)) return i; return -1 }"],
  ["map", "(f, t) { var n = this.length, a = $create(this, n), i = 0; if ($isTyped(this)) for (; i < n; i++) a[i] = $call(f, t, this[i], i, this); else for (; i < n; i++) if ($has(this, i)) $define(a, i, $call(f, t, this[i], i, this)); return a }"],
  ["filter", "(f, t) { var n = this.length, a = $create(this, 0), k = 0; for (var i = 0; i < n; i++) if ($has(this, i)) { var v = this[i]; if ($call(f, t, v, i, this)) $define(a, k++, v) } return a }"],
  ["flatMap", "(f, t) { var n = this.length, a = $create(this, 0), k = 0; for (var i = 0; i < n; i++) if ($has(this, i)) { var v = $call(f, t, this[i], i, this); if (!$isArray(v)) $define(a, k++, v); else for (var j = 0, m = $lengthOf(v); j < m; j++) if ($has(v, j)) $define(a, k++, v[j]) } return a }"],
  ["reduce", "(f, s) { for (var i = 0, n = this.length; i < n; i++) if ($has(this, i)) s = $call(f, void 0, s, this[i], i, this); return s }"],
  ["reduceRight", "(f, s) { for (var i = this.length - 1; i >= 0; i--) if ($has(this, i)) s = $call(f, void 0, s, this[i], i, this); return s }"],
  ["reduce1", "(f) { for (var s = this[0], i = 1, n = this.length; i < n; i++) if ($has(this, i)) s = $call(f, void 0, s, this[i], i, this); return s }"],
  ["reduceRight1", "(f) { for (var i = this.length - 1, s = this[i--]; i >= 0; i--) if ($has(this, i)) s = $call(f, void 0, s, this[i], i, this); return s }"],
  ["sort", "(f) { var c = this.length; " + SORT + " return $putSorted(this, a, c) }"],
  ["from", "(o, f, t) { " + TYPED_FROM + " var i = 0; if ($isPlain(o)) { for (var n = $lengthOf(o), a = $array(n); i < n; i++) $define(a, i, $call(f, t, $isBare(o) ? void 0 : o[i], i)); return a } var c = $array(0); for (var v of o) $define(c, i, $call(f, t, v, i++)); return c }"],
]);

/** For where the receiver may well be an iterator */
const OF_ITERATORS = [
  ["forEach", "", "$call(f, void 0, x, k++); return"],
  ["some", "", "if ($call(f, void 0, x, k++)) return true; return false"],
  ["every", "", "if (!$call(f, void 0, x, k++)) return false; return true"],
  ["find", "", "if ($call(f, void 0, x, k++)) return x; return"],
  ["reduce", "", "s = $call(f, void 0, s, x, k++); return s"],
  ["reduce", "1", "s = k++ === 0 ? x : $call(f, void 0, s, x, k - 1); return k === 0 ? $refuseEmpty(this) : s"],
];
for (const [name, end, each] of OF_ITERATORS) {
  const usual = TWINS.get(name + end)!, body = usual.indexOf("{") + 1;
  TWINS.set(name + "Of" + end, usual.slice(0, body) + " if ($isIterator(this)) { var k = 0; for (var x of this) " + each + " }" + usual.slice(body));
}

export const INNER = "$create $define $has $isKeyed $entries $goesOn $lastValue $toSort $putSorted $copy $isPlain $lengthOf $array $isTyped"
  .concat(" $isBare $isArray $lastKey $hasKeys $noteKeys $takeKeys $sortByKeys $defines $isGenerator $assigns $applies $slices $isIterator $refuseEmpty $promise $resolver $rejecter $refuse")
  .split(" ");

export const NOTHING_TO_REDUCE = "Iterator.prototype.reduce requires an initial value or an iterator that is not done.";

export const enum Inner {
  Create,
  Define,
  Has,
  IsKeyed,
  Entries,
  GoesOn,
  LastValue,
  ToSort,
  PutSorted,
  Copy,
  IsPlain,
  LengthOf,
  Array,
  /** It is a typed array, or it makes them. */
  IsTyped,
  /** An ordinary object has no elements and inherits none. */
  IsBare,
  IsArray,
  LastKey,
  HasKeys,
  NoteKeys,
  TakeKeys,
  SortByKeys,
  Defines,
  IsGenerator,
  Assigns,
  Applies,
  Slices,
  IsIterator,
  RefuseEmpty,
  Promise,
  Resolver,
  Rejecter,
  Refuse,
}

/** The last operand is the birth. */
export function givesBirth(which: u16): boolean {
  "use inline";
  return which === Inner.Create || which === Inner.Array;
}

function withRoom(made: JSObject, room: u32): JSObject {
  "use inline";
  if (room > 0 && made instanceof JSArray && made.elems.length === 0) makeRoom(made.elems, room);
  return made;
}

export function innerArray(which: u16, a: JS, b: JS, born: u16, room: u32): JS {
  "use inline";
  if (which === Inner.Array) return packedIfWanted(a, born) ?? withRoom(room > 0 && a === 0 ? newArray([]) : newListForCaller(0 + (a as int)), room);
  if (a instanceof TypedArray) return createLike(a, 0 + (b as int));
  const mayBePacked = born >= Born.First && born <= Born.Doubles && (a as JSArray).ownShape === realm.arrayShape && realm.arraySpecies.areIntact();
  return (mayBePacked ? packedIfWanted(b, born) : null) ?? withRoom(createLikeArray(a as JSArray, 0 + (b as int)), room);
}

function defineDouble(a: DoubleArray, i: int, value: JS): boolean {
  "use inline";
  if (!isProfiled() || typeof value !== "number" || i !== a.doubles.length || i >= a.planned) return i >= 0 && a.put(i, value);
  a.doubles.push(value);
  return true;
}

export function isBare(o: JSObject): boolean {
  "use inline";
  const shape = o.shape;
  return !shape.hasIndices && shape.proto === realm.objectProto && !epochs.indexedProtos && (o.flags & O.Pinned) === 0;
}

export function inner(which: u16, a: JS, b: JS, c: JS, met: u16, holds: u8): JS {
  "use inline";
  switch (which as Inner) {
    case Inner.Create:
    case Inner.Array:
      return undefined;
    case Inner.Define:
      if ((!isProfiled() || (holds & Holds.Doubles) !== 0) && a instanceof DoubleArray && defineDouble(a, b as int, c)) return undefined;
      else if ((met & Met.End) !== 0 && a instanceof JSArray && (b as int) === a.elems.length && !a.sparse && (b as int) < 0x1000000) a.elems.push(c);
      else if (a instanceof JSArray && (b as int) >= 0 && (b as int) < a.elems.length) a.elems[b as int] = c;
      else if (isProfiled() && a instanceof JSArray && (b as int) === a.elems.length && !a.sparse && a.elems.length < MOST_ELEMENTS) a.elems.push(c);
      else createIndex(a as JSObject, b as int, c);
      return undefined;
    case Inner.Has:
      if (isProfiled() && met === Met.Element && holds === Holds.Values && a instanceof JSArray && isInt32(b) && isInside(b, a.elems.length) && isUsual(a.elems[b])) return true;
      return a instanceof TypedArray || isKeyIn(b, a, met, holds);
    case Inner.IsKeyed:
      return a instanceof Collection;
    case Inner.Entries:
      return new CollectionIterator(a as Collection, Gives.Keys);
    case Inner.GoesOn:
      return (a as CollectionIterator).step() !== EMPTY;
    case Inner.LastKey:
      return (a as CollectionIterator).lastKey();
    case Inner.LastValue:
      return (a as CollectionIterator).lastValue();
    case Inner.ToSort:
      return toSort(a as JSObject, b);
    case Inner.PutSorted:
      return putSorted(a as JSObject, b as JSArray, 0 + (c as int));
    case Inner.Copy:
      return newArray((a as JSArray).elems.slice());
    case Inner.IsTyped:
      return a instanceof TypedArray || (a instanceof NativeFunction && a !== realm.arrayConstructor);
    case Inner.IsBare:
      return isBare(a as JSObject);
    case Inner.IsArray:
      return isArray(a);
    case Inner.IsPlain:
      return isOrdinary(a);
    case Inner.LengthOf:
      return lengthOf(a as JSObject);
    case Inner.HasKeys:
      return a instanceof Closure && a.code.keySign !== 0 && expectKeys(b as JSArray);
    case Inner.NoteKeys:
      noteKeys(a, b);
      return undefined;
    case Inner.TakeKeys:
      takeKeys((a as Closure).code.keySign, b as i32);
      return undefined;
    case Inner.SortByKeys:
      return putByKeys(a as JSObject, b as JSArray);
    case Inner.IsGenerator:
      return a instanceof GeneratorObject;
    case Inner.Assigns:
      return a === realm.assign;
    case Inner.Applies:
      return a === realm.apply;
    case Inner.Slices:
      return a === realm.call && b === realm.arraySlice;
    case Inner.IsIterator:
      return a instanceof NativeIterator;
    case Inner.RefuseEmpty:
      throwType(NOTHING_TO_REDUCE);
    case Inner.Promise:
      return new JSPromise(realm.promiseShape);
    case Inner.Resolver:
      return new Resolve(a as JSPromise);
    case Inner.Rejecter:
      return new Reject(a as Resolve);
    case Inner.Refuse:
      return rejectForThrow(new Reject(a as Resolve), b);
    case Inner.Defines:
      return a === realm.defineProperty && b instanceof JSObject && realm.lackOfDescription.areIntact();
  }
}

/** For whom a twin can stand in. */
const enum For {
  Array,
  TypedArray,
  Map,
  Set,
  /** `Array.from` */
  Constructor,
  TypedConstructor,
  Iterator,
}

class Unparsed extends Kept {
  fill(code: Code): void {
    const origin = new Origin(code.source, 0);
    compile(code, analyze(parseEval(origin.text, true, false, false, false, false), Role.Script, origin, null).unit.funcs[0]);
  }

  place(): void {}
}

const UNPARSED = new Unparsed();
const BEFORE = '"use strict";(';

export function sourceOfTwin(name: string, isShort: boolean, caller: Source, pos: int): Source {
  return sourceOf(name + TWINS.get(isShort ? name + "1" : name)!, caller, pos);
}

const inOrder = (x: string, y: string): string =>
  "if (" + y + " !== void 0 && (" + x + " === void 0 || " + isBefore(y, x) + ")) { t = " + x + "; " + x + " = " + y + "; " + y + " = t;";

export const enum Errand {
  Promise,
  Spread,
  SortTwo,
  SortThree,
  SortFew,
  Get,
  From,
  FromMapped,
}

const STEPS = [
  "Promise(f) { var p = $promise(f), r = $resolver(p); try { $call(f, void 0, r, $rejecter(r)) } catch (e) { $refuse(r, e) } return p }",
  "spread(a, v) { for (var x of v) $define(a, $lengthOf(a), x) }",
  "sort(f) { var x = this[0], y = this[1], r, t;" + inOrder("x", "y") + "} this[0] = x; this[1] = y; return this }",
  "sort(f) { var x = this[0], y = this[1], z = this[2], r, t;" + inOrder("x", "y") + "}" + inOrder("y", "z") + inOrder("x", "y") + "} }" +
    "this[0] = x; this[1] = y; this[2] = z; return this }",
  "sort(f, a) { for (var n = this.length, k = 0, i, j, m, r, v; k < n; k++) if ((a[k] = this[k]) === void 0) return $putSorted(this, $toSort(this, f), n);" +
    "for (k = 1; k < n; k++)" + insertFrom("0") + "for (k = 0; k < n; k++) this[k] = a[k]; return $putSorted(this, a, -1) }",
  "get(f) { var v = $call(f, this); return v }",
  "from(o) { var c = $array(0), i = 0; for (var v of o) $define(c, i++, v); return c }",
  "from(o, f, t) { var c = $array(0), i = 0; for (var v of o) $define(c, i, $call(f, t, v, i++)); return c }",
];

function sourceOf(text: string, caller: Source, pos: int): Source {
  const source = new Source(caller.path + "#" + pos, BEFORE + "function " + text + ")");
  source.isInternal = source.isTwin = true;
  source.isOnRecord = caller.isOnRecord || caller.isInternal;
  source.showsText = false;
  return source;
}

export function makeTwin(code: Code, isShort: boolean): void {
  code.needsElement = isShort;
  code.takesBound = true;
  code.takesNatives = code.name !== "sort" && code.name !== "flatMap";
  for (const method of realm.twinned.get(code.name)!) code.twinOf.push(method);
}

export function twinFor(name: string, count: int, caller: Source, pos: int): Code | null {
  const isShort = name.startsWith("reduce") && count === 1;
  if (!TWINS.has(name) || count < (name === "from" ? 2 : 1) || caller.isTwin) return null;
  const code = unparsed(name, sourceOfTwin(name, isShort, caller, pos));
  makeTwin(code, isShort);
  return code;
}

const FOR_ANY_OBJECT = [
  ["this.length", "$lengthOf(this)"],
  ["$isKeyed(this)", "false"],
  ["$isTyped(this)", "false"],
  ["$create(this, ", "$array("],
  ["$has(this, i)", "i in this"],
];

/** For a method of arrays that is not called by its name, or not for an array */
export function twinOfLent(f: NativeFunction, count: int, isForArrays: boolean, caller: Source, pos: int): Code | null {
  const isShort = f.name.startsWith("reduce") && count === 1, text = TWINS.get(isShort ? f.name + "1" : f.name);
  if (text === undefined || (!isForArrays && (isShort || f.name === "sort"))) return null;
  const its = isForArrays ? text : FOR_ANY_OBJECT.reduce<string>((it, [from, to]) => it.split(from).join(to), text);
  const source = sourceOf(f.name + its, caller, pos);
  source.isOnRecord = false;
  const code = unparsed(f.name, source);
  makeTwin(code, isShort);
  return code;
}

export const isConsumer = (f: JS): boolean => f instanceof NativeFunction && f.serial !== 0 && f.serial === realm.twinned.get(f.name + "Of")?.[For.Iterator];

/** For a method of iterators, whatever it is called for. That comes first. */
export function twinOfConsumer(f: NativeFunction, count: int, caller: Source, pos: int): Code {
  const each = OF_ITERATORS.find(([name, end]) => name + end === (f.name === "reduce" && count === 1 ? "reduce1" : f.name))![2];
  const name = f.name === "forEach" ? "each" : f.name, source = sourceOf(`${name}(o, f, s) { var k = 0; for (var x of o) ${each} }`, caller, pos);
  source.isOnRecord = false;
  return unparsed(name, source);
}

/** For what only plaits do by a script */
export function twinOfStep(step: Errand, caller: Source, pos: int): Code {
  return unparsed(STEPS[step].slice(0, STEPS[step].indexOf("(")), sourceOf(STEPS[step], caller, pos));
}

const MAKER = "make";
export const isMaker = (code: Code): boolean => code.source.isTwin && code.name === MAKER;

export function scriptToMake(code: Code, count: int): Code {
  const names = ["a", "b", "c", "d"].slice(0, count).join();
  return unparsed(MAKER, sourceOf(`${MAKER}(${names}) { return new this(${names}) }`, code.source, code.start));
}

function unparsed(name: string, source: Source): Code {
  const code = new Code(name, Kind.Normal, source);
  code.role = Role.Function;
  code.start = BEFORE.length;
  code.end = (source.length - 1) >>> 0;
  code.pending = UNPARSED;
  code.isStrict = code.isPlain = true;
  code.call = code.entry;
  return code;
}

/** `first` and `second` are arguments. */
export function canStandIn(twin: Code, f: NativeFunction, self: JS, first: JS, second: JS): boolean {
  "use inline";
  if (self instanceof JSArray) {
    return f.serial === twin.twinOf[For.Array] && takes(twin, first) && (!twin.needsElement || hasBothEnds(self) || startsPacked(self));
  }
  if (self instanceof TypedArray) return f.serial === twin.twinOf[For.TypedArray] && takes(twin, first) && self.isPlain() && self.usualLength() > 0;
  if (self instanceof Collection) return f.serial === twin.twinOf[self instanceof JSMap ? For.Map : For.Set] && takes(twin, first);
  if (self instanceof NativeIterator) return f.serial === twin.twinOf[For.Iterator] && first instanceof Closure && isPlainSource(self);
  if (!takes(twin, second)) return false;
  if (self === realm.arrayConstructor) return f.serial === twin.twinOf[For.Constructor] && isPlainSource(first);
  return f.serial === twin.twinOf[For.TypedConstructor] && makesTyped(self) && isPlainSource(first);
}

function takes(twin: Code, f: JS): boolean {
  "use inline";
  if (f instanceof Closure) return true;
  const it = twin.takesBound && f instanceof BoundFunction ? f.target : f;
  return it instanceof Closure || (twin.takesNatives && it instanceof NativeFunction && it.realm === realm && isBrief(it.does));
}

export const isOfArrayConstructor = (twin: Code, f: NativeFunction): boolean => f.serial === twin.twinOf[For.Constructor];

export const isArrayFrom = (f: NativeFunction): boolean => f.serial === realm.twinned.get("from")![For.Constructor];

function hasBothEnds(a: JSArray): boolean {
  "use inline";
  const n = a.elems.length;
  return n > 0 && a.elems[0] !== EMPTY && a.elems[n - 1] !== EMPTY && !a.sparse;
}

function makesTyped(c: JS): boolean {
  "use noinline";
  "use repeatable";
  return c instanceof NativeFunction && realm.typedConstructors.includes(c);
}

function startsPacked(a: JSArray): boolean {
  "use noinline";
  "use repeatable";
  return isPacked(a) && a.doubles.length > 0 && a.doubles.length === a.length;
}

function isPlainSource(o: JS): boolean {
  "use noinline";
  "use repeatable";
  if (o instanceof JSArray) return iteratesPlainly(o);
  if (typeof o === "string") return realm.stringIteration.areIntact();
  if (o instanceof TypedArray) return o.iteratesPlainly();
  if (!isOrdinary(o)) return (o instanceof Collection || o instanceof NativeIterator) && o.iteratesPlainly();
  return o.shape.proto === realm.objectProto && o.shape.find(symIterator) < 0 && realm.objectProto.shape.find(symIterator) < 0;
}

export const nameOfTwinned = (twin: string): string => (twin.endsWith("Of") ? twin.slice(0, -2) : twin);

export function noteTwinned(): void {
  const holders = [realm.arrayProto, realm.typedShapes[0].proto!.shape.proto, realm.mapShape.proto, realm.setShape.proto, realm.arrayConstructor, realm.typedConstructors[0].shape.proto];
  for (const name of TWINS.keys()) {
    const serialIn = (holder: JSObject | null): u32 => (getV(holder, keyOfString(nameOfTwinned(name))) as NativeFunction | undefined)?.serial ?? 0;
    const serials = [...holders, name.endsWith("Of") ? realm.iteratorProto : realm.objectProto].map<u32>(serialIn);
    if (name === "filter") serials[For.TypedArray] = 0;
    realm.twinned.set(name, serials);
  }
}
