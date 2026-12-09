"use dough";
import { addressOf, arbitrary, atom, bytesAt, check, EMPTY, hasRoomFor, stackUsed } from "dough";
import { Ask, BUFFERS, HAS_CHANGED, Is, IS_WATCHING, NOTED, Trait } from "./asks.ts";
import { Args, ask, Cache, Declared, declared, faces, Fitted, functionOf, JSBigInt, JSObject, JSSymbol, keyOf, quietly, rooms, scratch } from "./things.ts";
import { Shown, shown, stack, Thing, thingOf, tooDeep, wait } from "./things.ts";
import type { CellHandler, CellReader, FieldReader, FieldWriter, JS, Native, Resume } from "./things.ts";

// What engine/guest.ts offers, for a guest in Bun.

// ── what the host has to reckon with ──

declare function anyOffer(): void;
let kept: JS | Empty = EMPTY;

function anything(a: JS, b: JS): JS {
  "use noinline";
  kept = arbitrary<boolean>() ? a : b;
  anyOffer();
  return arbitrary<JS>();
}

class Models {
  readonly native: Native = (self, args, newTarget) => {
    "use model";
    return anything(self, newTarget);
  };
  readonly reader: FieldReader = (o, field) => {
    "use model";
    return arbitrary<JS | Empty>();
  };
  readonly writer: FieldWriter = (o, field, value) => {
    "use model";
    anything(o, value);
  };
  readonly resume: Resume = (value, rejected) => {
    "use model";
    anything(value, value);
  };
}
export const models = new Models();

// ── values ──

export function intern(s: string): Atom {
  "use offered";
  return atom(s);
}

export function fits(bytes: number): boolean {
  "use offered";
  return bytes < 2147483648 && hasRoomFor(bytes);
}

export function isFunction(v: JS): boolean {
  "use offered";
  return v instanceof Thing && (v.flags & Trait.Function) !== 0;
}

export function typeOf(v: JS): Atom {
  "use offered";
  if (typeof v === "number") return "number";
  if (typeof v === "string") return "string";
  if (typeof v === "boolean") return "boolean";
  if (v === undefined) return "undefined";
  return v instanceof JSSymbol ? "symbol" : v instanceof JSBigInt ? "bigint" : isFunction(v) ? "function" : "object";
}

export function isTruthy(v: JS): boolean {
  "use offered";
  if (typeof v === "number") return v !== 0 && v === v;
  if (typeof v === "string") return v.length > 0;
  return typeof v === "boolean" ? v : v instanceof JSBigInt ? v.word !== 0n || v.large !== null : v != null;
}

export function areSame(a: JS, b: JS): boolean {
  "use offered";
  if (typeof a === "number") return typeof b === "number" && a === b;
  if (typeof a === "string") return typeof b === "string" && a === b;
  return a instanceof JSBigInt ? quietly(Ask.AreSame, a, b) === true : a === b;
}

export function looksAtThis(f: JSObject): boolean {
  "use offered js";
  return quietly(Ask.LooksAtThis, f) === true;
}

export function takesAtMost(f: JSObject, count: u8): boolean {
  "use offered js";
  return quietly(Ask.TakesAtMost, f, count) === true;
}

export function isDeclared(o: JSObject): boolean {
  "use offered";
  return o instanceof Fitted || (o.flags & Trait.Pinned) !== 0 || quietly(Ask.Inherits, o) === true;
}

export function textOf(v: JS): string {
  "use offered js";
  return typeof v === "string" ? v : typeof v === "number" ? String(v) : (ask(Ask.TextOf, v) as string);
}

export function numberOf(v: JS): number {
  "use offered js";
  return typeof v === "number" ? v : (ask(Ask.NumberOf, v) as number);
}

export function operate(op: Int<0, 11>, a: JS, b: JS): JS {
  "use offered js";
  return ask(Ask.Operate, a, b, op);
}

export function compare(a: JS, b: JS): number {
  "use offered js";
  return ask(Ask.Compare, a, b) as number;
}

export function negate(v: JS): JS {
  "use offered js";
  return ask(Ask.Negate, v);
}

export function complement(v: JS): JS {
  "use offered js";
  return ask(Ask.Complement, v);
}

export function wellKnown(name: Atom): JS {
  "use offered";
  return quietly(Ask.WellKnown, name);
}

export function bigOfU64(x: u64): JS {
  "use offered";
  return new JSBigInt(x, true, x >> 63n === 0n, null);
}

export function bigOfI64(x: i64): JS {
  "use offered";
  return new JSBigInt(BigInt.asUintN(64, x), x >= 0n, true, null);
}

export function isWord(v: JS, isSigned: boolean): boolean {
  "use offered";
  return v instanceof JSBigInt && (isSigned ? v.fitsSigned : v.fitsUnsigned);
}

export function wordOf(v: JS): u64 {
  "use offered";
  return v instanceof JSBigInt ? v.word : 0n;
}

// ── properties and calls ──

export function site(key: string): Cache {
  "use offered";
  return new Cache(key);
}

export function get(v: JS, c: Cache, at: u32): JS {
  "use offered js";
  return ask(Ask.Get, v, keyOf(c));
}

export function set(v: JS, c: Cache, value: JS, at: u32): void {
  "use offered js";
  ask(Ask.Set, v, keyOf(c), value);
}

export function define(o: JSObject, c: Cache, value: JS): void {
  "use offered js";
  ask(Ask.Define, o, keyOf(c), value);
}

export function getAt(v: JS, key: JS, at: u32): JS {
  "use offered js";
  return ask(Ask.GetAt, v, key);
}

export function setAt(v: JS, key: JS, value: JS, at: u32): void {
  "use offered js";
  ask(Ask.SetAt, v, key, value);
}

export function has(key: JS, v: JS): boolean {
  "use offered js";
  return ask(Ask.Has, key, v) === true;
}

export function global(c: Cache): JS {
  "use offered js";
  return ask(Ask.Global, keyOf(c));
}

export function imported(namespace: JS, c: Cache): JS | Empty {
  "use offered";
  const v = quietly(Ask.Imported, namespace, keyOf(c));
  return v === namespace ? EMPTY : v;
}

export function isInstance(v: JS, c: JS): boolean {
  "use offered js";
  return ask(Ask.IsInstance, v, c) === true;
}

function isAtHand(f: JS, self: JS): boolean {
  return self === undefined && f instanceof Thing && f.is === Is.Theirs && f.flags === Trait.Function && f.id < NOTED && scratch[IS_WATCHING] === 0;
}

function isPlain(v: JS): boolean {
  return typeof v === "number" || typeof v === "boolean" || v == null;
}

export function call0(f: JS, self: JS): JS {
  "use offered js";
  return isAtHand(f, self) ? ask(Ask.CallAtOnce, (f as Thing).id) : ask(Ask.Call, f, self, 0);
}

export function call1(f: JS, self: JS, a: JS): JS {
  "use offered js";
  return isAtHand(f, self) && isPlain(a) ? ask(Ask.CallAtOnce, (f as Thing).id, a) : ask(Ask.Call, f, self, 1, a);
}

export function call2(f: JS, self: JS, a: JS, b: JS): JS {
  "use offered js";
  return isAtHand(f, self) && isPlain(a) && isPlain(b) ? ask(Ask.CallAtOnce, (f as Thing).id, a, b) : ask(Ask.Call, f, self, 2, a, b);
}

export function call3(f: JS, self: JS, a: JS, b: JS, c: JS): JS {
  "use offered js";
  return isAtHand(f, self) && isPlain(a) && isPlain(b) && isPlain(c) ? ask(Ask.CallAtOnce, (f as Thing).id, a, b, c) : ask(Ask.Call, f, self, 3, a, b, c);
}

export function call4(f: JS, self: JS, a: JS, b: JS, c: JS, d: JS): JS {
  "use offered js";
  return isAtHand(f, self) && isPlain(a) && isPlain(b) && isPlain(c) && isPlain(d) ? ask(Ask.CallAtOnce, (f as Thing).id, a, b, c, d) : ask(Ask.Call, f, self, 4, a, b, c, d);
}

export function invoke0(o: JS, key: Cache): JS {
  "use offered js";
  return ask(Ask.Invoke, o, keyOf(key), 0);
}

export function invoke1(o: JS, key: Cache, a: JS): JS {
  "use offered js";
  return ask(Ask.Invoke, o, keyOf(key), 1, a);
}

export function invoke2(o: JS, key: Cache, a: JS, b: JS): JS {
  "use offered js";
  return ask(Ask.Invoke, o, keyOf(key), 2, a, b);
}

export function invoke3(o: JS, key: Cache, a: JS, b: JS, c: JS): JS {
  "use offered js";
  return ask(Ask.Invoke, o, keyOf(key), 3, a, b, c);
}

export function invoke4(o: JS, key: Cache, a: JS, b: JS, c: JS, d: JS): JS {
  "use offered js";
  return ask(Ask.Invoke, o, keyOf(key), 4, a, b, c, d);
}

export function apply(f: JS, self: JS, list: JSObject, at: u32): JS {
  "use offered js";
  return ask(Ask.Apply, f, self, list);
}

export function construct(f: JS, list: JSObject, newTarget: JS, at: u32): JSObject {
  "use offered js";
  return ask(Ask.Construct, f, list, newTarget) as JSObject;
}

// ── objects and lists ──

export function newObject(): JSObject {
  "use offered";
  return new Thing(0, Is.NewObject);
}

export function add(o: JSObject, c: Cache, value: JS): void {
  "use offered";
  const key = keyOf(c);
  thingOf(o).items.push(key, value);
}

export function record1(title: Cache, a: JS): JS {
  "use offered js";
  const made = new Thing(0, Is.NewRecord);
  made.items.push(keyOf(title), a);
  return made;
}

export function record2(title: Cache, a: JS, b: JS): JS {
  "use offered js";
  const made = new Thing(0, Is.NewRecord);
  made.items.push(keyOf(title), a, b);
  return made;
}

export function record3(title: Cache, a: JS, b: JS, c: JS): JS {
  "use offered js";
  const made = new Thing(0, Is.NewRecord);
  made.items.push(keyOf(title), a, b, c);
  return made;
}

export function record4(title: Cache, a: JS, b: JS, c: JS, d: JS): JS {
  "use offered js";
  const made = new Thing(0, Is.NewRecord);
  made.items.push(keyOf(title), a, b, c, d);
  return made;
}

export function newList(): JSObject {
  "use offered";
  return new Thing(0, Is.NewList);
}

export function rest(args: Args, from: u32): JSObject {
  "use offered";
  const list = new Thing(0, Is.NewList);
  for (let i = from; i < args.length; i++) list.items.push(args.at(i));
  return list;
}

export function append(list: JSObject, v: JS): void {
  "use offered";
  thingOf(list).items.push(v);
}

export function isList(v: JS): boolean {
  "use offered js";
  return ask(Ask.IsList, v) === true;
}

export function itemIn(list: JS, i: u32): JS | Empty {
  "use offered";
  if (!(list instanceof Thing)) return EMPTY;
  if (i >= list.items.length) countIn(list);
  return i < list.items.length ? list.items[i] : EMPTY;
}

// ── what native code copies ──

/** The items end before the first hole. */
export function countIn(v: JS): int {
  "use offered";
  if (!(v instanceof Thing)) return -1;
  if (v.is === Is.NewList) return v.items.length;
  v.items.length = 0;
  return quietly(Ask.Peek, v) as int;
}

export function itemsOf(list: JS): View<(JS | Empty)[]> {
  "use offered";
  return (list as Thing).items;
}

/** What has been put in a room, if it is the number of one. */
export function numbersOf(list: JS): View<number[]> {
  "use offered";
  return rooms[list === 1 ? 1 : list === 2 ? 2 : list === 3 ? 3 : 0].numbers;
}

export function listOf(items: Own<(JS | Empty)[]>): JSObject {
  "use offered";
  const list = new Thing(0, Is.NewList);
  list.items = items;
  return list;
}

export function refill(list: JS, items: Own<(JS | Empty)[]>): void {
  "use offered";
  if (!(list instanceof Thing)) return;
  list.items = items;
  list.isChanged = true;
}

export function isOrdinary(v: JS): boolean {
  "use offered";
  return v instanceof JSObject && quietly(Ask.IsOrdinary, v) === true;
}

export function dataOf(o: JSObject, c: Cache): JS | Empty {
  "use offered";
  const v = quietly(Ask.DataOf, o, keyOf(c), tooDeep);
  return v === tooDeep ? EMPTY : v;
}

export function scriptFor(title: Cache): JSObject | null {
  "use offered";
  return null;
}

export function putData(o: JSObject, c: Cache, v: JS): boolean {
  "use offered";
  return quietly(Ask.PutData, o, keyOf(c), v) === true;
}

export function lengthIn(list: JSObject, c: Cache): Int<-1, 2147483647> {
  "use offered";
  return quietly(Ask.LengthIn, list) as Int<-1, 2147483647>;
}

export function isPlainList(list: JSObject, c: Cache): boolean {
  "use offered";
  return lengthIn(list, c) >= 0;
}

export function itemAt(list: JSObject, i: int): JS | Empty {
  "use offered";
  const v = quietly(Ask.ItemAt, list, i, tooDeep);
  return v === tooDeep ? EMPTY : v;
}

export function rareItem(list: JSObject, i: u32): JS | Empty {
  "use offered";
  return EMPTY;
}

export function replaceItem(list: JSObject, i: int, v: JS): boolean {
  "use offered";
  return quietly(Ask.ReplaceItem, list, i, v) === true;
}

export function pushTo(list: JSObject, v: JS): boolean {
  "use offered";
  return quietly(Ask.PushTo, list, v) === true;
}

export function popFrom(list: JSObject): JS | Empty {
  "use offered";
  const v = quietly(Ask.PopFrom, list, tooDeep);
  return v === tooDeep ? EMPTY : v;
}

export function shorten(list: JSObject, length: int): boolean {
  "use offered";
  return quietly(Ask.Shorten, list, length) === true;
}

export function hasOwn(v: JS, c: Cache): boolean {
  "use offered";
  return v instanceof JSObject && quietly(Ask.HasOwn, v, keyOf(c)) === true;
}

export function afterKey(o: JSObject, from: int, c: Cache, isOptional: boolean): int {
  "use offered";
  return from < 0 ? -1 : (quietly(Ask.AfterKey, o, from, keyOf(c), isOptional) as int);
}

export function endsAt(o: JSObject, from: int): boolean {
  "use offered";
  return quietly(Ask.EndsAt, o, from) === true;
}

export function isTable(v: JS, hasValues: boolean): boolean {
  "use offered";
  return v instanceof Thing && quietly(Ask.IsTable, v, hasValues) === true;
}

export function entriesOf(table: JS): JSObject {
  "use offered";
  const all = new Thing(0, Is.NewList);
  quietly(Ask.Entries, all, table);
  return all;
}

export function newTable(hasValues: boolean): JSObject {
  "use offered";
  return quietly(Ask.NewTable, hasValues) as JSObject;
}

export function enter(table: JS, key: JS, value: JS): boolean {
  "use offered";
  return quietly(Ask.Enter, table, key, value) === true;
}

export function clear(table: JS): void {
  "use offered";
  quietly(Ask.Clear, table);
}

/** JavaScript is told when the loan ends. */
export function cut(list: JS, length: u32): void {
  "use offered";
  if (!(list instanceof Thing)) return;
  list.isChanged = true;
  if (length < list.items.length) list.items.length = length;
}

export function putItem(list: JS, i: u32, v: JS): void {
  "use offered";
  if (!(list instanceof Thing)) return;
  if (i < list.items.length) list.items[i] = v;
  else list.items.push(v);
}

export function putField(o: JS, c: Cache, v: JS): void {
  "use offered js";
  ask(Ask.PutField, o, keyOf(c), v);
}

export function pin(o: JSObject): boolean {
  "use offered";
  return quietly(Ask.Pin, o) === true;
}

export function giveUp(o: JSObject): boolean {
  "use offered js";
  thingOf(o).items = [];
  return thingOf(o).is === Is.NewList || quietly(Ask.GiveUp, o) === true;
}

/** Each is followed by whether native code leaves it as it is. */
const lent = new Thing(0, Is.NewList);

export function note(o: JSObject, isFixed: boolean): void {
  "use offered";
  lent.items.push(o, isFixed);
}

export function loans(): u32 {
  "use offered";
  return lent.items.length;
}

export function canBeLent(from: u32, isChanged: boolean, isWatched: boolean): boolean {
  "use offered";
  const these = new Thing(0, Is.NewList);
  for (let i = from; i < lent.items.length; i++) these.items.push(lent.items[i]);
  return quietly(Ask.CanBeLent, these, from, isChanged, isWatched) === true;
}

/** The bridge has looked before it returned. */
export function isAllAsLent(): boolean {
  "use offered";
  return scratch[HAS_CHANGED] === 0;
}

export function endLoans(from: u32): void {
  "use offered";
  for (let i = from; i < lent.items.length; i += 2) {
    const it = thingOf(lent.items[i] as JSObject);
    if (it.isChanged && it.is === Is.Theirs) quietly(Ask.Replace, it, it.items.length);
    it.isChanged = false;
  }
  lent.items.length = from;
  quietly(Ask.EndLoans, from);
}

// ── typed arrays ──

export function isTyped(v: JS, kind: u8): boolean {
  "use offered";
  return v instanceof Thing && quietly(Ask.KindOfTyped, v) === kind;
}

export function isOfType(v: JS, kind: u8): boolean {
  "use offered";
  return v instanceof Thing && ((quietly(Ask.KindOfTyped, v) as int) & 63) === kind;
}

export function bytesOf(v: JS, kind: u8): View<Uint8Array> {
  "use offered";
  const base = stackUsed(stack), address = v instanceof Thing ? (quietly(Ask.BytesOf, v, kind) as number) : 0;
  return bytesAt(address, address === 0 ? 0 : (stack[base + 1] as int));
}

export function borrow(v: JS): boolean {
  "use offered";
  return quietly(Ask.Borrow, v) === true;
}

export function giveBack(v: JS): void {
  "use offered";
  quietly(Ask.GiveBack, v);
}

let buffers: int = 0;

export function typedOf(bytes: Own<Uint8Array>, kind: Int<0, 11>, lent: boolean): JSObject {
  "use offered";
  check(shown.size < BUFFERS - 1);
  do buffers = (buffers % (BUFFERS - 1)) + 1;
  while (shown.has(buffers));
  const it = new Shown(bytes, kind), number = buffers;
  shown.set(number, it);
  if (addressOf(it.bytes) !== 0) faces.set(addressOf(it.bytes), number);
  return quietly(Ask.TypedOf, number, kind, addressOf(it.bytes), it.bytes.length, lent) as JSObject;
}

/** What is in Bun's heap cannot be made to stay. It moves. */
export function share(v: JS): JS {
  "use offered";
  const how = quietly(Ask.CanStay, v);
  if (how !== 1) return how === 0 ? v : undefined;
  const kind = 0 + (quietly(Ask.KindOfTyped, v) as Int<0, 11>), made = typedOf(bytesOf(v, kind).slice(), kind, true);
  return quietly(Ask.Detach, v) === true ? made : undefined;
}

export function keep(v: JS): JS {
  "use offered";
  return quietly(Ask.CanStay, v) === 0 ? v : undefined;
}

export function sharerOf(bytes: Uint8Array, kind: u8): JS {
  "use offered";
  const number = faces.get(addressOf(bytes));
  return number === undefined || shown.get(number)!.kind !== kind ? undefined : quietly(Ask.SharerOf, number);
}

// ── functions and classes ──

export function newFunction(name: string, arity: u8, body: Own<Native>): JSObject {
  "use offered";
  return functionOf(name, arity, body);
}

export function hold(o: JSObject, what: JS): void {
  "use offered";
  thingOf(o).held = what;
}

export function heldBy(o: JSObject): JS {
  "use offered";
  return thingOf(o).held;
}

export function faceOfField(o: JSObject, field: u32): JS {
  "use offered";
  return thingOf(o).items.at(field) as JS;
}

export function setFaceOfField(o: JSObject, field: u32, face: JS): void {
  "use offered";
  const it = thingOf(o);
  while (it.items.length <= field) it.items.push(undefined);
  it.items[field] = face;
}

export function newClass(name: string, arity: u8, body: Own<Native>, base: JS, isDeclared: boolean): JSObject {
  "use offered js";
  const c = newFunction(name, arity, body);
  thingOf(c).items.push(true);
  ask(Ask.NewClass, c, base, isDeclared);
  return c;
}

export function addMethod(c: JSObject, isStatic: boolean, name: string, arity: u8, body: Own<Native>): void {
  "use offered js";
  quietly(Ask.AddMethod, c, isStatic, name, newFunction(name.startsWith("@@") ? "[Symbol." + name.slice(2) + "]" : name, arity, body));
}

export function addAccessor(c: JSObject, isStatic: boolean, name: string, getter: JS, setter: JS): void {
  "use offered";
  quietly(Ask.AddAccessor, c, isStatic, name, getter, setter);
}

export function addStaticField(c: JSObject, name: string, getter: JS, setter: JS): void {
  "use offered";
  quietly(Ask.AddStaticField, c, name, getter, setter);
}

export function declare(nth: Int<0, 4095>, c: JSObject, fields: JSObject, read: Own<FieldReader>, write: Own<FieldWriter>, isClosed: boolean): void {
  "use offered";
  declared.set(12288 + nth, new Declared(read, write));
  quietly(Ask.Declare, 12288 + nth, c, fields);
}

// ── errors ──

export function typeError(message: string): JSObject {
  "use offered";
  return quietly(Ask.Error, message, 0) as JSObject;
}

export function rangeError(message: string): JSObject {
  "use offered";
  return quietly(Ask.Error, message, 1) as JSObject;
}

export function exhausted(message: string): JSObject {
  "use offered";
  return rangeError(message);
}

export function trapError(message: string): JSObject {
  "use offered";
  return quietly(Ask.Error, message, 2) as JSObject;
}

/** Every guest would have to bring along what this takes. */
export function joined(first: string, second: string, third: string): string {
  "use offered";
  return first + second + third;
}

export function kindOf(v: JS): string {
  "use offered";
  return quietly(Ask.KindOf, v) as string;
}

// ── promises ──

export function later(resume: Own<Resume>): void {
  "use offered";
  quietly(Ask.Later, wait(resume));
}

export function laterApart(resume: Own<Resume>): void {
  "use offered";
  later(resume);
}

export function context(): JS {
  "use offered";
  return undefined;
}

export function enterContext(context: JS): void {
  "use offered";
}

export function newPromise(): JSObject {
  "use offered";
  return quietly(Ask.NewPromise) as JSObject;
}

export function isPromise(v: JS): boolean {
  "use offered";
  return v instanceof Thing && quietly(Ask.IsPromise, v) === true;
}

export function resolve(promise: JSObject, value: JS): void {
  "use offered js";
  ask(Ask.Resolve, promise, value);
}

export function fulfill(promise: JSObject, value: JS): void {
  "use offered";
  quietly(Ask.Resolve, promise, value);
}

export function reject(promise: JSObject, reason: JS): void {
  "use offered";
  quietly(Ask.Reject, promise, reason);
}

export function awaitFor(value: JS, resume: Own<Resume>): void {
  "use offered js";
  ask(Ask.AwaitFor, value, wait(resume));
}

export function takeBack(sorts: u32): void {
  "use offered";
}

export function newIterator(next: Own<Native>, close: Own<Native>): JSObject {
  "use offered";
  return quietly(Ask.NewIterator, newFunction("next", 1, next), newFunction("return", 1, close)) as JSObject;
}
