"use dough";
import { addressOf, EMPTY, hashOfPlace, weak } from "dough";
import { ProxyObject } from "./builtins/proxy.ts";
import { Cache, Collection, isPacked, isUnderWay, JSArray, JSObject, JSSymbol, mouldOf, newObject, O, P, realm, rootShape, sameValue, Shape, summaryOf, throwType, TypedArray, watching } from "./index.ts";
import { decline, spellOut } from "./index.ts";
import type { JS, Key } from "./index.ts";

// Native code works on copies of arrays, plain objects, maps and sets. Whatever could tell them from the originals is refused or throws.

const ODD = O.Exotic | O.Virtual | O.Lazy;

export function isOrdinaryObject(v: JS): boolean {
  return v instanceof JSObject && (v.flags & (ODD | O.Callable)) === 0;
}

/** Of an ordinary object. Empty unless it has the property itself and that takes no code to read, or nothing has it. */
export function dataOf(o: JSObject, c: Cache): JS | Empty {
  const shape = o.shape;
  if (shape === c.own) return o.slot(c.slot);
  if (!isOrdinaryObject(o)) return EMPTY;
  const slot = shape.find(c.key);
  if (slot < 0) return isInherited(shape, c.key) ? EMPTY : undefined;
  if ((shape.flagsAt(slot) & P.Accessor) !== 0) return EMPTY;
  if (!shape.isDict && !watching.isOn) c.findsIn(shape, slot);
  return o.slot(slot);
}

function isInherited(shape: Shape, key: Key): boolean {
  for (let at = shape.proto; at !== null; at = at.shape.proto) if ((at.flags & ODD) !== 0 || at.shape.find(key) >= 0) return true;
  return false;
}

/** False if it would take code, or fail. */
export function putData(o: JSObject, key: Key, slot: int, v: JS): boolean {
  "use noinline";
  if (!isOrdinaryObject(o) || (o.flags & O.Guarded) !== 0) return false;
  if (slot >= 0) return o.overwrite(slot, v);
  if ((o.flags & O.Extensible) === 0 || isInherited(o.shape, key)) return false;
  o.append(key, v, P.All);
  return true;
}

/** Like `dataOf`. */
export function dataNamed(v: JS, name: Atom): JS | Empty {
  "use noinline";
  "use repeatable";
  if (!isOrdinaryObject(v)) return EMPTY;
  const shape = (v as JSObject).shape, slot = shape.find(name);
  if (slot < 0) return isInherited(shape, name) ? EMPTY : undefined;
  return (shape.flagsAt(slot) & P.Accessor) !== 0 ? EMPTY : (v as JSObject).slot(slot);
}

export function isUnseen(key: Key | Empty): boolean {
  return key === EMPTY || (key instanceof JSSymbol && key.isPrivate);
}

function nextSeen(shape: Shape, from: int): int {
  let at = from;
  while (at < shape.count && isUnseen(shape.table.keys[at])) at++;
  return at;
}

/** Where to look for the key after `key`, if that is the first from `from` on. Else -1. */
export function afterKey(o: JSObject, from: int, key: Key, isOptional: boolean): int {
  if (from < 0) return -1;
  const shape = o.shape, at = nextSeen(shape, from);
  if (at >= shape.count || shape.table.keys[at] !== key) return isOptional ? at : -1;
  return (shape.flagsAt(at) & P.Enumerable) === 0 || (isOptional && o.slot(at) === undefined) ? -1 : at + 1;
}

export function endsAt(o: JSObject, from: int): boolean {
  return from >= 0 && nextSeen(o.shape, from) === o.shape.count && o.shape.proto === realm.objectProto;
}

/** -1 unless it is an array with the usual methods. */
export function countOf(v: JS): int {
  if (!(v instanceof JSArray)) return -1;
  if (!isPacked(v)) v.isSimple();
  const shape = v.shape;
  if (shape === realm.arrayShape) return v.length;
  if (shape.proto !== realm.arrayProto) return -1;
  for (let i = 0; i < shape.count; i++) if (!isUnseen(shape.table.keys[i]) && realm.arrayProto.shape.find(shape.table.keys[i] as Key) >= 0) return -1;
  return v.length;
}

/** After `countOf`. Empty for a hole, or if it takes code to read it. */
export function itemOf(a: JSArray, i: u32): JS | Empty {
  if (i < a.elems.length) return a.elems[i];
  if (isPacked(a)) return i < a.doubles.length ? a.doubles[i] : EMPTY;
  if (a.isFrozen) return itemOf(a.thawed(), i);
  const slot = a.shape.find(i);
  return slot < 0 || (a.shape.flagsAt(slot) & P.Accessor) !== 0 ? EMPTY : a.slot(slot);
}

export function hasAll(o: JSObject, flags: u8, among: u8): boolean {
  for (let i = 0; i < o.shape.count; i++) if (!isUnseen(o.shape.table.keys[i]) && (o.shape.flagsAt(i) & among) !== flags) return false;
  return true;
}

const COUNTED_ON = O.Relied | O.Promised | O.Asked;

export function isUntouched(o: JSObject): boolean {
  if (o instanceof JSArray) return o.isSimple() && o.flags === (O.Extensible | O.Virtual);
  spellOut(o);
  return (o.flags & ~COUNTED_ON) === O.Extensible && hasAll(o, P.All, P.All);
}

function staysTheSame(o: JSObject): boolean {
  if ((o.flags & O.Pinned) !== 0) return mouldOf(o) === null;
  return (o.flags & O.Extensible) === 0 && hasAll(o, 0, P.Writable | P.Configurable | P.Accessor) && !(o instanceof Collection);
}

export function pinnedShape(of: Shape): Shape {
  const made = of.without(P.Writable | P.Configurable);
  for (let i = 0; i < made.count; i++) if (!isUnseen(made.table.keys[i])) made.table.flags[i] |= P.Declared;
  return made;
}

/** From now on it cannot be changed. */
export function pin(o: JSObject): boolean {
  if (isUnderWay(o)) return false;
  if (staysTheSame(o)) return true;
  if (!isUntouched(o)) return false;
  if (o instanceof JSArray) o.fixLength();
  const summary = !o.shape.isDict && !o.shape.hasIndices && hasAll(o, 0, P.Watched) ? summaryOf(o) : null;
  if (summary !== null && o.flags === O.Extensible) o.storage().reshape(summary.pinned());
  else for (let i = 0; i < o.shape.count; i++) if (!isUnseen(o.shape.table.keys[i])) o.setFlags(i, (o.shape.flagsAt(i) & P.Enumerable) | P.Declared);
  o.flags |= O.Pinned;
  return true;
}

let gone: Shape | null = null;

function shapeOfGone(): Shape {
  const nothing = new ProxyObject(newObject(), newObject());
  nothing.handler = null;
  return rootShape(nothing).special().without(0);
}

/** From now on it cannot be used. */
export function giveUp(o: JSObject): boolean {
  if (!isUntouched(o) || isUnderWay(o)) return false;
  if (o instanceof JSArray) o.empty();
  if (o instanceof Collection) o.clear();
  if ((o.flags & COUNTED_ON) !== 0) o.setProto(null);
  for (let i = o.shape.count - 1; i >= 0; i--) if ((o.shape.flagsAt(i) & P.Watched) !== 0) o.setFlags(i, P.All);
  o.storage().reshape((gone ??= shapeOfGone()));
  o.flags = O.Exotic | O.Virtual | O.Pinned;
  return true;
}

export function isGone(o: JSObject): boolean {
  "use inline";
  return (o.flags & (O.Exotic | O.Pinned)) === (O.Exotic | O.Pinned);
}

export function hasBeenGivenUp(): never {
  decline("This has been given to a Dough module, which owns it now. Give it a copy");
}

// ── while a function has the copy ──

export class Loan {
  /** The elements of an array, until something asks for them. */
  items: (JS | Empty)[] = [];
  was: (JS | Empty)[] = [];
  isAsked = false;
  isWatched = false;
  shape: Shape | null = null;
  constructor(
    readonly of: JSObject,
    /** Native code does not change it. */
    readonly isFixed: boolean,
  ) {}
}

export const loans: Loan[] = [];
/** What has to be compared when JavaScript returns. */
const doubtful: Loan[] = [];

export function note(o: JSObject, isFixed: boolean): void {
  spellOut(o);
  loans.push(new Loan(o, isFixed));
}

export function askedFor(loan: Loan): void {
  if (!loan.isAsked) loan.was = loan.items.slice();
  loan.isAsked = true;
  doubtful.push(loan);
}

/** What is done to the copies can be done to the originals later. */
function canBePutBack(from: int): boolean {
  let end = from;
  for (; end < loans.length; end++) {
    const o = loans[end].of;
    if (loans[end].isFixed) continue;
    if ((o.flags & (O.Extensible | O.Guarded | O.Marked)) !== O.Extensible || !(o instanceof JSArray ? o.isSimple() : hasAll(o, P.Writable, P.Writable))) break;
    o.flags |= O.Marked;
  }
  let can = end === loans.length;
  for (let i = from; i < end; i++) can &&= !loans[i].isFixed || (loans[i].of.flags & O.Marked) === 0;
  for (let i = from; i < end; i++) loans[i].of.flags &= ~O.Marked;
  return can;
}

/** To a program */
function areAlike(a: Shape, b: Shape): boolean {
  if (a === b) return true;
  let are = a.count === b.count && a.proto === b.proto;
  for (let i = 0; are && i < a.count; i++) are = a.table.keys[i] === b.table.keys[i] && ((a.flagsAt(i) ^ b.flagsAt(i)) & (P.All | P.Accessor)) === 0;
  return are;
}

function isAsItWas(loan: Loan): boolean {
  const o = loan.of;
  if (o instanceof JSArray) return !o.sparse && o.elems.length === loan.was.length && o.elems.every((v, i) => v !== EMPTY && sameValue(v, loan.was[i] as JS));
  return areAlike(o.shape, loan.shape!) && loan.was.every((v, i) => sameValue(o.slot(i), v as JS));
}

export function isAllAsLent(): boolean {
  let kept = 0;
  let isSo = true;
  for (let i = 0; i < doubtful.length; i++) {
    const loan = doubtful[i], o = loan.of;
    const isSame = isAsItWas(loan);
    isSo &&= isSame;
    if (isSame && o instanceof JSArray) o.putAside(loans.lastIndexOf(loan) & 0xffff);
    else doubtful[kept++] = loan;
  }
  doubtful.length = kept;
  return isSo;
}

function watch(from: int): boolean {
  if (loans.length > 0xffff || !isAllAsLent()) return false;
  for (let i = from; i < loans.length; i++) {
    const loan = loans[i], o = loan.of;
    if (staysTheSame(o) || (o instanceof JSArray && o.isAside)) continue;
    if (o instanceof JSArray ? !o.isSimple() : o.shape.isDict || (o.flags & O.Declared) !== 0) return false;
    loan.isWatched = true;
    if (o instanceof JSArray) {
      o.putAside(i & 0xffff);
      continue;
    }
    loan.shape = o.shape;
    for (let k = 0; k < o.shape.count; k++) loan.was.push(o.slot(k));
    doubtful.push(loan);
  }
  return true;
}

export function canBeLent(from: int, isChanged: boolean, isWatched: boolean): boolean {
  for (let i = from; i < loans.length; i++) if (isGone(loans[i].of)) return false;
  return (!isChanged || canBePutBack(from)) && (!isWatched || watch(from));
}

export function endLoans(from: int): void {
  while (loans.length > from) {
    const loan = loans[loans.length - 1], o = loan.of;
    if (loan.isWatched) {
      loan.isAsked = true;
      if (o instanceof JSArray && o.isAside) o.isSimple();
      doubtful.splice(doubtful.lastIndexOf(loan), 1);
    }
    loans.pop();
  }
}

// ── typed arrays of which native code has the bytes ──

const NEAR = 8, MOST = 1 << 26;
let shared = weak<TypedArray>(64);

function isListed(a: TypedArray): boolean {
  const at = hashOfPlace(a.block.bytes);
  for (let i = 0; i < NEAR; i++) {
    const there = shared[(at + a.kind * NEAR + i) % shared.length];
    if (there == null) shared[(at + a.kind * NEAR + i) % shared.length] = a;
    if (there == null) return true;
  }
  return false;
}

/** False if another stands for the bytes. */
export function share(a: TypedArray): boolean {
  const known = sharerOf(a.block.bytes, a.kind);
  if (known !== undefined || addressOf(a.block.bytes) === 0) return known === undefined || known === a;
  for (let room = shared.length * 2; !isListed(a) && room <= MOST; room *= 2) {
    const old = shared;
    shared = weak<TypedArray>(room);
    let fits = true;
    for (let i = 0; i < old.length; i++) {
      const each = old[i];
      fits &&= each == null || isListed(each);
    }
    if (!fits) shared = old;
  }
  return true;
}

export function sharerOf(bytes: Uint8Array, kind: u8): JS {
  const at = hashOfPlace(bytes);
  for (let i = 0; i < NEAR; i++) {
    const a = shared[(at + kind * NEAR + i) % shared.length];
    if (a != null && a.kind === kind && addressOf(a.block.bytes) === addressOf(bytes) && a.block.bytes.length === bytes.length) return a;
  }
  return undefined;
}
