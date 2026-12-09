"use dough";
import { attempt, Brief, Deferred, dropPlaits, dropPlaitsBy, firstRealm } from "./index.ts";
import { ahead, Change, hasChanged, hiddenIn, isMakeshift, isOld } from "./index.ts";
import { isTiered, numberToBe, originOfImport, spellOut } from "./index.ts";
import { Accessor, breakPromise, Cache, Fields, lineAndColumn, observing, epochs, isFinished, FUNCTIONS, isBroken, isFixed, keyInMessage, knownCaches, renumberPromises, Scope, ScopeInfo, Pledged } from "./index.ts";
import { Broken, Import, keepSample, Embedded, lineOf, markOf, setPromise } from "./index.ts";
import { fixed, identityHash, isInt32 } from "dough";
import { isOfFirstRealm, knownClosures, knownDoubles, knownInts, knownNatives, knownObjects, knownScopes, knownShapes, knownSymbols, knownTexts, Settled, sizeOfTable } from "./index.ts";
import { Block, numberOfClass, NO_BLOCK, TypedArray, Closure, Code, compile, fitByFinal, INSTANCES, isVirtualKey, ITERATION, JSFunction, JSSymbol, symIterator, JSObject, keyOfString, NativeFunction, noteChanged, noteSetback, O, Other, P, realm, RegExpObject, relyOnOriginals, rootShape, sameValue, Shape, TDZ, useCopies, Variable } from "./index.ts";
import type { JS, Key } from "./index.ts";

/** Where it comes from. */
export const enum From {
  Scope,
  Variable,
  Global,
  Property,
  /** The shape that `new` starts with. */
  Root,
  Itself,
  /** Literals have been fitted. */
  Literal,
  Cache,
  /** A property of what is above the home of a method. */
  Super,
  /** What gives the instances of a class their fields. */
  Fields,
  Getter,
  /** A scope around the function that another need finds. */
  ScopeOf,
  /** A property whose key the need `index` finds. */
  Keyed,
  /** An import from a module whose exports are just values. */
  Supplied,
}

export const knownBlocks = fixed<Block>(sizeOfTable(Settled.Literal + 3), NO_BLOCK);

/** The empty key also stands for what the object inherits from. */
const promisedOf = new Map<JSObject, Gc<Map<Key, Gc<u32[]>>>>();

/** Null: it inherits from something else. */
export function promiseBroken(o: JSObject, key: Key | null): void {
  const all = promisedOf.get(o);
  if (all === undefined) return;
  if (key === null) [...all.keys()].filter(each => (o.flags & O.IsProto) !== 0 || each === "" || o.shape.find(each) < 0).forEach(each => promiseBroken(o, each));
  else if (all.has(key)) for (const what of all.get(key)!) if (breakPromise(what)) noteSetback(() => "the promised property " + keyInMessage(key) + " changes");
}

export function canBeWatched(v: Variable): boolean {
  return !v.isElusive;
}

const watchedScopes = new Map<Fixed<JS>, Pledged>();

export function watchesVariables(): boolean {
  "use inline";
  return watchedScopes.size !== 0;
}

export function variableChanges(vars: Fixed<JS>, i: int): void {
  "use noinline";
  const pledged = watchedScopes.get(vars);
  if (pledged === undefined || pledged.promises[i] === 0) return;
  if (breakPromise(pledged.promises[i])) noteSetback(() => "a promised variable changes");
  noteChanged(vars, i);
  pledged.promises[i] = 0;
}

/** Variables that plaits assign without a word, and some more */
const unannounced = new Uint8Array(4096);
const placeOfVariable = (vars: Fixed<JS>, i: int): int => (identityHash(vars) + i) & 4095;

export function needsNoWord(scope: Scope, i: int): boolean {
  if ((watchedScopes.get(scope.vars)?.promises[i] ?? 0) !== 0) return false;
  unannounced[placeOfVariable(scope.vars, i)] = 1;
  return true;
}

export function mayBeWatched(scope: Scope, i: u16): boolean {
  "use inline";
  const info = scope.info;
  return info.isWatched && (info.pledged.vars !== scope.vars || info.pledged.promises[i] !== 0);
}

export function changesIn(scope: Scope, i: u16): void {
  "use noinline";
  scope.info.pledged = watchedScopes.get(scope.vars) ?? scope.info.pledged;
  variableChanges(scope.vars, i);
}

class Tally extends Change {
  private hasDone = true;

  constructor(private readonly info: ScopeInfo) {
    super();
  }

  redo(): void {
    this.hasDone = this.info.made < 2;
    if (this.hasDone) tally(this.info);
  }

  undo(): void {
    if (this.hasDone) this.info.made--;
  }
}

export function tally(info: ScopeInfo): void {
  "use noinline";
  if (ahead.now !== null && !ahead.looksAgain && isOld(info)) hasChanged(new Tally(info));
  if (info.made === 1 && info.isRelied) dropPlaitsBy(info);
  if (++info.made === 2 && breakPromise(info.once)) noteSetback(() => "a second scope with " + info.names.slice(0, 5).join() + " is made");
}

function countOn(info: ScopeInfo | null, once: u32): void {
  if (info === null || once === 0 || info.once === once) return;
  info.once = once;
  if (info.made > 1) breakPromise(once);
}

function watchVariable(vars: Fixed<JS>, i: int, bit: u32): void {
  if (!watchedScopes.has(vars)) watchedScopes.set(vars, new Pledged(vars));
  watchedScopes.get(vars)!.promises[i] = bit;
  if (unannounced[placeOfVariable(vars, i)] === 0) return;
  unannounced.fill(0);
  dropPlaits("a variable is counted on");
}

export function kindOfSettled(v: JS): Settled {
  if (v instanceof Closure) return Settled.Closure;
  if (v instanceof NativeFunction) return v.serial === 0 ? Settled.Object : Settled.Native;
  if (v instanceof Brief && v.kinds !== 0) return Settled.Brief;
  if (v instanceof JSObject) return v instanceof RegExpObject ? Settled.RegExp : Settled.Object;
  if (v instanceof JSSymbol) return Settled.Symbol;
  if (typeof v === "string") return Settled.Text;
  if (typeof v === "boolean" || v === null) return Settled.Unit;
  return isInt32(v) ? Settled.Int : typeof v === "number" ? Settled.Double : Settled.No;
}

const numbered = new Set<u32>();
let highest: u32 = 0;

function give(s: JSSymbol, n: u32): void {
  s.number = n;
  numbered.add(n);
}

/** If it can be, the same in every run */
function freeNumberFor(s: JSSymbol): u32 {
  if (s.tag !== "" && !numbered.has(markOf(s.tag))) return markOf(s.tag);
  while (numbered.has(++highest));
  return highest;
}

/** What a profile says of it. */
export function numberFor(v: JS): number {
  if (v instanceof JSSymbol && v.number === 0) give(v, freeNumberFor(v));
  if (v instanceof JSSymbol) return v.number;
  if (v instanceof Closure) return v.code.serial;
  if (v instanceof NativeFunction) return v.serial;
  if (v instanceof Brief) return v.kinds;
  if (v instanceof RegExpObject) return v.pattern.mark();
  return typeof v === "number" ? v : v === null ? 2 : Number(v === true);
}

/** The slot of a property that can be watched, or -1. */
export function plainSlot(o: JS, key: Key): int {
  if (!(o instanceof JSObject) || (o.flags & (O.Exotic | O.Virtual)) !== 0) return -1;
  if (o instanceof JSFunction && isVirtualKey(key)) o.materialize();
  const slot = o.shape.find(key);
  return slot >= 0 && (o.shape.flagsAt(slot) & P.Accessor) === 0 ? slot : -1;
}

export function getterOf(o: JS, key: Key): Closure | null {
  const slot = o instanceof JSObject && (o.flags & (O.Exotic | O.Virtual)) === 0 ? o.shape.find(key) : -1;
  const v = slot < 0 ? undefined : (o as JSObject).slot(slot);
  return v instanceof Accessor && v.getter instanceof Closure ? v.getter : null;
}

export function scopeOf(fn: Closure, hops: int): Fixed<JS> {
  if (hops < 0) return fn.code.imports[-1 - hops].vars;
  let s = fn.scope;
  for (let i = 0; i < hops; i++) s = s.parent!;
  return s.vars;
}

function infoOf(fn: Closure, hops: int): ScopeInfo {
  let s = fn.scope;
  for (let i = 0; i < hops; i++) s = s.parent!;
  return s.info;
}

/** By place and kind. A module may be there twice. */
const suppliers = new Map<int, Import>();

function suppliedTo(fn: Closure, n: Need): JS {
  const it = fn.code.imports.at(n.index), at = 32 * n.place + n.kind;
  if (it === undefined || it.scope !== null || isBroken(n.bit)) return TDZ;
  if (!suppliers.has(at)) suppliers.set(at, it);
  return n.place === 0 || suppliers.get(at) === it ? it.vars[it.index] : TDZ;
}

/** The places in `knownBlocks` that are given up again if the group is not ready. */
const reserved: int[] = [];

/** The kind, and 32 times the place of the block of which it is the whole. */
function isOfKind(v: JS, what: i32): boolean {
  if (numberOfClass(v) !== (what & 31) || what < 32) return numberOfClass(v) === what;
  const { block, whole } = v as TypedArray;
  if (knownBlocks[what >> 5] === NO_BLOCK) knownBlocks[reserved[reserved.push(what >> 5) - 1]] = block;
  return knownBlocks[what >> 5] === whole;
}

class Need {
  constructor(
    readonly from: From,
    /** How far up the scope is, which one it is, or the need that finds the object. */
    readonly parent: int,
    readonly index: int,
    readonly key: Key,
    readonly kind: Settled,
    readonly value: number,
    readonly place: int,
    readonly bit: u32,
  ) {}
}

/** `index` tells its ancestry. */
function isPrototype(n: Need): boolean {
  return (n.from === From.Root || n.from === From.Property) && n.index !== 0;
}

function isScope(n: Need): boolean {
  return n.from === From.Scope || n.from === From.ScopeOf;
}

const unready = new Map<Code, Need>();

export function describeUnready(): string[] {
  const all = [...unready].filter(([code]) => code.needs !== null);
  return all.map(([code, n]) => "not ready: " + code.name + " " + lineAndColumn(code.source, code.start) + " needs " + [n.from, n.parent, n.index, keyInMessage(n.key), "kind", n.kind, n.value, isBroken(n.bit) ? "broken" : ""].join(" "));
}

export class Needs {
  readonly all: Need[] = [];
  /** The one that stood in the way. */
  private blocked = -1;
  private found: JS[] = [];
  isPending = false;
  isExpected = false;

  constructor(
    readonly number: int,
    /** That they have been met. With 0, whoever counts on the function has to wait for that. */
    readonly promise: u32,
    n: Fields,
  ) {
    while (!n.isOver()) {
      this.all.push(new Need((n.number() | 0) as From, n.number() | 0, n.number() | 0, keyOfString(n.text()), (n.number() | 0) as Settled, n.number(), n.number() | 0, n.number() >>> 0));
    }
  }

  private holderFor(n: Need): JS {
    if (n.from === From.Super) return (this.found[n.parent] as Closure).home!.shape.proto;
    return n.from === From.Global ? realm.global : this.found[n.parent];
  }

  private keyFor(n: Need): Key {
    return n.from === From.Keyed ? (this.found[n.index] as JSSymbol) : n.key;
  }

  private find(n: Need, fn: Closure): JS {
    if (isScope(n)) {
      const inner = n.from === From.Scope ? fn : (this.found[n.index] as Closure);
      if (n.parent < 0 && originOfImport(inner.code, n.parent) !== n.key) return false;
      const vars = scopeOf(inner, n.parent);
      if (n.parent >= 0) infoOf(inner, n.parent).isWatched = true;
      if (n.parent >= 0) countOn(infoOf(inner, n.parent), n.bit);
      return !isBroken(n.bit) && (knownScopes[n.place] ??= vars) === vars;
    }
    if (n.from === From.Itself && isTiered) countOn(fn.code.around, n.bit);
    if (n.from === From.Itself) return isBroken(n.bit) ? TDZ : fn;
    if (n.from === From.Fields) return fn.fields;
    if (n.from === From.Literal || n.from === From.Cache) return undefined;
    if (n.from === From.Variable) return isBroken(n.bit) ? TDZ : knownScopes[n.parent]![n.index];
    if (n.from === From.Supplied) return suppliedTo(fn, n);
    const holder = this.holderFor(n);
    if (n.from === From.Getter) return (isBroken(n.bit) ? null : getterOf(holder, n.key)) ?? TDZ;
    if (!isBroken(n.bit)) spellOut(holder);
    const slot = isBroken(n.bit) || (n.from === From.Global && realm.lexicals.hasOwn(n.key)) ? -1 : plainSlot(holder, this.keyFor(n));
    return slot < 0 || hiddenIn(holder as JSObject, this.keyFor(n)) !== undefined ? TDZ : (holder as JSObject).slot(slot);
  }

  private isMet(n: Need, v: JS, group: Closure[]): boolean {
    if (n.from === From.Cache) return true;
    if (isScope(n)) return v === true;
    if (n.from === From.Literal) return fitByFinal(realm.objectShape, n.value as u16) !== 0;
    if ((n.bit & INSTANCES) !== 0 && ((this.found[n.parent] as JSObject).shape.other & Other.HasInstance) !== 0) return false;
    if (isPrototype(n) && !(v instanceof JSObject && isFinished(rootShape(v), n.index))) return false;
    if (n.from === From.Root && n.value !== 0 && (!(v instanceof JSObject) || fitByFinal(rootShape(v), n.value as u16) === 0)) return false;
    if (n.from === From.Root && n.index === 0 && (n.bit & INSTANCES) === 0) return v !== TDZ;
    if (n.kind === Settled.Literal) return sameValue(v, n.value);
    if (n.kind === Settled.Unit || n.kind === Settled.RegExp) return kindOfSettled(v) === n.kind && numberFor(v) === n.value && !isMakeshift(v);
    if (n.kind === Settled.Brief) return v instanceof Brief && v.kinds === n.value && v.realm === realm;
    if (v instanceof JSSymbol && v.number === 0 && n.kind === Settled.Symbol && !numbered.has(n.value >>> 0)) give(v, n.value >>> 0);
    if (v instanceof JSSymbol) return n.kind === Settled.Symbol && v.number === n.value;
    if (v instanceof NativeFunction && n.kind === Settled.Native) return v.ownRealm() === realm && v.serial === n.value;
    if (n.kind === Settled.Object && n.from !== From.Root && n.value !== 0) return isOfKind(v, n.value | 0);
    if (!(v instanceof Closure) || n.kind !== Settled.Closure) return kindOfSettled(v) === n.kind || (n.kind === Settled.Object && v instanceof JSObject);
    return n.value === 0 || (v.realm === realm && numberOf(v.code) === n.value && canBeCounted(v, group));
  }

  private epoch: u32 = 0;
  private tries: u32 = 0;

  /** Though it finds the same. */
  private mayBeMetNow(n: Need, isFirst: boolean): boolean {
    if (isPrototype(n) ? this.epoch === epochs.protos : !(this.found[this.blocked] instanceof Closure)) return false;
    return !isFirst || ++this.tries < 16 || (this.tries & 15) === 0;
  }

  areMet(fn: Closure, group: Closure[]): boolean {
    if (this.blocked >= 0 && this.find(this.all[this.blocked], fn) === this.found[this.blocked] && !this.mayBeMetNow(this.all[this.blocked], group.length === 1)) return false;
    this.epoch = epochs.protos;
    this.found = [];
    for (const n of this.all) {
      const v = this.find(n, fn);
      this.found.push(v);
      if (this.isMet(n, v, group)) continue;
      this.blocked = this.found.length - 1;
      if (observing.countsDetours) unready.set(fn.code, n);
      if (n.from === From.Global) missing = n.key;
      return false;
    }
    return true;
  }

  /** The place of the need that is not met, unless it only waits for another function. */
  obstacle(): int {
    const v = this.found.at(this.blocked);
    return this.blocked < 0 || (v instanceof Closure && v.code.needs?.number === this.all[this.blocked].value) ? -1 : this.blocked;
  }

  /** All that it takes for its copies to step aside. */
  introduce(fn: Closure): boolean {
    this.introduceAs(this.formerly, fn);
    return this.introduceAs(this.itself(), fn);
  }

  private introduceAs(itself: Need | undefined, fn: Closure): boolean {
    if (itself !== undefined && this.find(itself, fn) !== fn) return false;
    if (itself !== undefined) knownClosures[itself.place] = fn;
    return true;
  }

  private itself(): Need | undefined {
    return this.all.find(n => n.from === From.Itself);
  }

  /** The copies of an earlier plan are still called by those that have not been replaced. */
  private formerly: Need | undefined = undefined;

  succeed(earlier: Needs): void {
    this.formerly = earlier.itself() ?? earlier.formerly;
  }

  fulfil(fn: Closure): void {
    this.introduceAs(this.formerly, fn);
    for (let i = 0; i < this.all.length; i++) {
      const n = this.all[i];
      const v = this.found[i];
      if (n.bit !== 0 && n.from === From.Variable) watchVariable(knownScopes[n.parent]!, n.index, n.bit);
      else if (n.from === From.Supplied) watchVariable(fn.code.imports[n.index].vars, fn.code.imports[n.index].index, n.bit);
      else if (n.bit !== 0 && !isScope(n) && n.from !== From.Itself) rely(this.holderFor(n) as JSObject, this.keyFor(n), (n.bit & ~INSTANCES) >>> 0);
      if (n.from === From.Super) promise((this.found[n.parent] as Closure).home!, "", n.bit);
      if ((n.bit & INSTANCES) !== 0) (this.found[n.parent] as JSObject).flags |= O.Asked;
      if (n.from === From.Cache) knownCaches[n.place] = new Cache(n.key);
      else if (n.from === From.Root) knownShapes[n.place] = (this.found[n.parent] as Closure).instanceShape();
      else if (n.kind === Settled.Closure) knownClosures[n.place] = v as Closure;
      else if (n.kind === Settled.Native) knownNatives[n.place] = v as NativeFunction;
      else if (n.kind === Settled.Object || n.kind === Settled.Brief) knownObjects[n.place] = v as JSObject;
      else if (n.kind === Settled.RegExp) knownObjects[n.place] = (v as RegExpObject).promised();
      else if (n.kind === Settled.Symbol) knownSymbols[n.place] = v as JSSymbol;
      else if (n.kind === Settled.Text) knownTexts[n.place] = v as string;
      else if (n.kind === Settled.Int) knownInts[n.place] = v as i32;
      else if (n.kind === Settled.Double) knownDoubles[n.place] = v as number;
    }
  }
}

export function rely(holder: JSObject, key: Key, bit: u32): void {
  const slot = holder.shape.find(key);
  if (slot >= 0 && (holder.shape.flagsAt(slot) & (P.Writable | P.Configurable)) === 0) return;
  if (slot >= 0) holder.watch(slot);
  promise(holder, key, bit);
}

function promise(o: JSObject, key: Key, what: u32): void {
  o.flags |= O.Promised;
  if (!promisedOf.has(o)) promisedOf.set(o, new Map<Key, Gc<u32[]>>());
  const all = promisedOf.get(o)!;
  if (!all.has(key)) all.set(key, []);
  if (!all.get(key)!.includes(what)) all.get(key)!.push(what);
}

export function numberOf(code: Code): int {
  const pending = code.pending;
  if (pending !== null) compile(code, pending);
  return code.needs?.number ?? (code.id || numberToBe(code));
}

/** If all in `group` can. */
function canBeReady(fn: Closure, group: Closure[]): boolean {
  const needs = fn.code.needs;
  if (needs === null || needs.isPending) return true;
  needs.isPending = true;
  group.push(fn);
  return needs.areMet(fn, group);
}

function canBeCounted(fn: Closure, group: Closure[]): boolean {
  const needs = fn.code.needs;
  if (isTiered) keepSample(fn);
  if (needs === null || needs.promise === 0) return canBeReady(fn, group);
  if (!needs.isExpected) introduced.push(fn);
  needs.isExpected = true;
  return needs.introduce(fn);
}

/** Copies may contain them, and cannot be used until they are ready. */
const introduced: Closure[] = [];
let held: Closure[] = [];
let isCatchingUp = false;
let missed = 0;

function readyIntroduced(): void {
  if (isCatchingUp) return;
  isCatchingUp = true;
  for (let fn = introduced.pop(); fn !== undefined; fn = introduced.pop()) if (!isReady(fn)) held.push(fn);
  isCatchingUp = false;
}

/** A copy has handed over, maybe because of that. */
export function isTimeForHeld(): boolean {
  return held.length > 0 && ++missed > 16 + (held.length >> 2);
}

export function tryHeldAgain(): void {
  missed = 0;
  held = held.splice(0).filter(fn => !isReady(fn)).concat(held);
}

/** The global that has last stood in the way */
let missing: Key | null = null;
const asked = new Set<Key>();

/** If it is one that waits to be asked for. What runs once gets no second chance. */
export function madeWhatWasMissing(): boolean {
  const [key, global] = [missing, realm.global];
  missing = null;
  const slot = key === null || asked.has(key) || realm !== firstRealm || ahead.now !== null ? -1 : global.shape.find(key);
  if (slot < 0 || !(global.slot(slot) instanceof Deferred)) return false;
  asked.add(key!);
  return attempt<boolean>(() => (global.getProp(key!), true), () => false);
}

export function isReady(fn: Closure): boolean {
  if (!isOfFirstRealm(fn)) return false;
  numberOf(fn.code);
  if (fn.code.needs === null) return true;
  if (ahead.now !== null) return false;
  const group: Closure[] = [];
  const can = canBeReady(fn, group);
  for (const place of reserved.splice(0)) if (!can) knownBlocks[place] = NO_BLOCK;
  for (const f of group) {
    const needs = f.code.needs!;
    needs.isPending = false;
    if (!can) continue;
    needs.fulfil(f);
    setPromise(needs.promise, Broken.No);
    f.code.needs = null;
    if (isTiered) keepSample(f);
    useCopies(f.code, needs.number);
  }
  if (introduced.length > 0) readyIntroduced();
  return can;
}

export function relyOnBuiltins(): void {
  for (const key of ["call", "apply"]) rely(realm.functionProto, keyOfString(key), FUNCTIONS);
  realm.arrayIteration.beReliedOn(ITERATION);
  rely(realm.iteratorProto, symIterator, ITERATION);
  rely(realm.objectProto, "valueOf", ITERATION);
  relyOnOriginals();
}

export function retire(): void {
  renumberPromises();
  for (const pledged of watchedScopes.values()) pledged.vars = null;
  watchedScopes.clear();
  for (const all of promisedOf.values()) for (const [key, list] of all) all.set(key, list.filter(isFixed));
}

export function needsOf(i: int, number: int): Needs | null {
  const fields = new Fields(lineOf(Embedded.Needs, i));
  return fields.isOver() ? null : new Needs(number, fields.number() >>> 0, fields);
}
