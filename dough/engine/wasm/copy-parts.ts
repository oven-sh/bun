"use dough";
// What the functions consist of that source.ts writes for an `Instance`. It is not part of the engine: what is used of it is put in their place.
import { bitsOf, isAimedAt, isInt32, isAsked, lane, roomOnStack, stackUsed, u64, u64x2 } from "dough";
import * as E from "../index.ts";
import type { JS } from "../index.ts";
import { answerTimer, chosenIn, comeBack, DefType, DEPTH, ExceptionObject, fits, Func, GcObject, Instance, isCatchable, Machine, NumberArray, ref, RefArray } from "./index.ts";
import { FOR_COPIES, illegal, nothing, NOTHING, outOfTable, outsideOfArray, pagesOf, roundabout, runLaidOut, signed, spillException, Struct, T, textIn, wordFromJS } from "./index.ts";
import { TagObject, tooDeep, trap, unwrapped } from "./index.ts";
import type { ValType } from "./index.ts";

/** The first register that is free. */
export function scratch(instance: Instance): u32 {
  const at = instance.machine.top;
  if (at > DEPTH) tooDeep();
  return at;
}

export function vectorIn(R: Window<u64>, at: u16): u64x2 {
  return u64x2(R.get(at), R.get((at + 1) & 0xffff));
}

export function setVector(R: Window<u64>, at: u16, x: u64x2): void {
  R.set(at, lane(x, 0));
  R.set((at + 1) & 0xffff, lane(x, 1));
}

export function through(f: Func, a: u64, b: u64, c: u64, d: u64): u64 {
  return f.call(f, a, b, c, d);
}

export function referent(f: JS): Func {
  return (f as Func | null) ?? trap("call_ref to a null reference");
}

export function element(instance: Instance, table: u32, type: u32, i: u64): Func {
  instance.chosen = i;
  return chosenIn(instance, instance.tables[table], instance.module.types[type].id);
}

export function rankAt(instance: Instance, i: i32): u32 {
  const ranks = instance.ranks;
  return i >>> 0 < ranks.length ? ranks[i >>> 0] : 0;
}

/** Of the first table. `isOwn`: its rank says that it is of the type. */
export function nearElement(instance: Instance, type: u32, i: i32, isOwn: boolean): Func {
  const funcs = instance.table.funcs, f = i >>> 0 < funcs.length ? funcs[i >>> 0] : null;
  if (f !== null && (isOwn || (f.instance === null && f.type === instance.types[type]))) return f;
  return element(instance, 0, type, u64(i >>> 0));
}

export function elementLike(instance: Instance, type: u32, i: i32): Func {
  const funcs = instance.table.funcs, f = i >>> 0 < funcs.length ? funcs[i >>> 0] : null;
  return f !== null && f.type === instance.types[type] ? f : element(instance, 0, type, u64(i >>> 0));
}

export function funcInTable(instance: Instance, table: u32, i: u32): JS {
  const all = instance.tables[table].funcs;
  return i < all.length ? all[i] : outOfTable();
}

export function valueInTable(instance: Instance, table: u32, i: u32): JS {
  const all = instance.tables[table].values;
  return i < all.length ? all[i] : outOfTable();
}

export function putInTable(instance: Instance, table: u32, i: u32, value: JS): void {
  const all = instance.tables[table].values;
  if (i >= all.length) outOfTable();
  all[i] = value;
}

export function slotOf(f: Func, isOwn: boolean): i32 {
  return isOwn ? f.slot : 0;
}

/** So that `slotAt` finds it */
export function slotNoted(instance: Instance, type: u32, i: i32, f: Func, isOwn: boolean): i32 {
  if (isOwn && f.slot !== 0) element(instance, 0, type, u64(i >>> 0));
  return slotOf(f, isOwn);
}

/** Or 0. `first`: the ranks of that type are above. */
export function slotAt(instance: Instance, i: i32, first: u32): i32 {
  const ways = instance.ways, slot = ((i >>> 0 < ways.length ? ways[i >>> 0] : 0) - first) | 0;
  return slot >>> 0 < 65536 ? slot : 0;
}

export function lookUp(): void {
  if (isAsked()) answerTimer();
}

export function isDeep(): boolean {
  return roomOnStack() < FOR_COPIES;
}

function isForLayingOut(f: E.JSObject | null): f is E.Closure {
  return f instanceof E.Closure && f.code.anyGate === 0 && f.code.isPlain && stackUsed(E.stack) <= E.STACK_LIMIT - 4;
}

function laidOut(f: E.Closure, count: u32, a: JS, b: JS, c: JS, d: JS): JS {
  const base = stackUsed(E.stack);
  if (count > 0) E.stack[base] = a;
  if (count > 1) E.stack[base + 1] = b;
  if (count > 2) E.stack[base + 2] = c;
  if (count > 3) E.stack[base + 3] = d;
  return runLaidOut(f, base, count);
}

export function call0(f: E.JSObject | null): JS {
  return isForLayingOut(f) ? laidOut(f, 0, undefined, undefined, undefined, undefined) : E.call0(f!, undefined);
}

export function call1(f: E.JSObject | null, a: JS): JS {
  return isForLayingOut(f) ? laidOut(f, 1, a, undefined, undefined, undefined) : E.call1(f!, undefined, a);
}

export function call2(f: E.JSObject | null, a: JS, b: JS): JS {
  return isForLayingOut(f) ? laidOut(f, 2, a, b, undefined, undefined) : E.call2(f!, undefined, a, b);
}

export function call3(f: E.JSObject | null, a: JS, b: JS, c: JS): JS {
  return isForLayingOut(f) ? laidOut(f, 3, a, b, c, undefined) : E.call3(f!, undefined, a, b, c);
}

export function call4(f: E.JSObject | null, a: JS, b: JS, c: JS, d: JS): JS {
  return isForLayingOut(f) ? laidOut(f, 4, a, b, c, d) : E.call4(f!, undefined, a, b, c, d);
}

export function push(at: u32, v: JS): void {
  E.stack[at] = v;
}

export function callReserved(f: E.JSObject | null, at: u32, count: u32): JS {
  return E.callReserved(f!, at, count);
}

export function integerFrom(v: JS): i32 {
  return isInt32(v) ? v : signed(wordFromJS(T.I32, v));
}

export function doubleFrom(v: JS): u64 {
  return typeof v === "number" ? bitsOf(v) : wordFromJS(T.F64, v);
}

export function charCodeIn(v: JS, i: u32): i32 {
  const s = textIn(v);
  return i < s.length ? s.charCodeAt(i) : illegal();
}

/** It may need another far memory. */
export function throughOrAround(from: Instance, f: Func, a: u64, b: u64, c: u64, d: u64): u64 {
  const to = f.instance;
  return to === from || to === null || isAimedAt(to.view, true) ? f.call(f, a, b, c, d) : roundabout(f, a, b, c, d);
}

/** Where to take over from the interpreter, or 0. */
export function takeOver(m: Machine): i32 {
  const again = m.again;
  m.again = 0;
  return again;
}

export function framed(m: Machine): u32 {
  if (m.from > DEPTH) tooDeep();
  return m.from;
}

export function pagesNow(instance: Instance): i32 {
  return pagesOf(instance.memory);
}

export function pagesIn(bytes: Uint8Array): i32 {
  return Math.trunc(bytes.length / 65536) | 0;
}

export function referenceType(instance: Instance, type: u32, isNullable: boolean): ValType {
  return ref(instance.types[type].id, isNullable);
}

export function expectSomething(a: Struct): void {
  if (a === NOTHING) nothing();
}

/** Nothing has none. */
export function expectReferences(a: Struct, count: u32): void {
  if (a.refs.length < count) nothing();
}

export function beyond(a: Struct, what: string): never {
  if (a === NOTHING) nothing();
  outsideOfArray(what);
}

export function referencesIn(a: JS): RefArray {
  return a instanceof RefArray ? a : nothing();
}

export function numbersIn(a: JS): NumberArray {
  return a instanceof NumberArray ? a : nothing();
}

export function objectIn(a: JS): GcObject {
  return a instanceof GcObject ? a : nothing();
}

/** Of a type of functions that the module defines, or null */
export function isOfType(instance: Instance, a: JS, type: u32, isNullable: boolean): boolean {
  return fits(a, referenceType(instance, type, isNullable));
}

/** `depth`: how many types it is derived from */
export function isDerived(a: GcObject, type: DefType, depth: u32): boolean {
  if (a.type === type) return true;
  const line = a.type.line;
  return depth < line.length && line[depth] === type;
}

export function topNow(): u32 {
  return stackUsed(E.stack);
}

export function depthNow(): u32 {
  return E.vm.depth;
}

export type Realm = E.Realm;

export function realmNow(): E.Realm {
  return E.realm;
}

/** If so, all is as it was when the function began. */
export function arrives(m: Machine, thrown: JS, at: u32, top: u32, depth: u32, realm: E.Realm): boolean {
  if (!isCatchable(thrown)) return false;
  comeBack(top, depth, realm);
  m.leave(at);
  return true;
}

/** `thrown` has that tag. */
export function unpack(m: Machine, thrown: JS, tag: TagObject, at: u32): void {
  if (thrown instanceof ExceptionObject) spillException(thrown, tag.type.params, at);
  else m.refs[at] = unwrapped(thrown);
}
