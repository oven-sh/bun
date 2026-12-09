"use dough";
import { addressOf, arbitrary, askBun, bytesAt, check, collectGarbage, extend, finalOf, floatOf, int, latin1, load64, originOf, stack as newStack, stackInUse, stackReady } from "dough";
import { stackUsed, storeLatin1, storeUtf16, u64, utf16, weak, welcomeAt, withUnits, wrapU64 } from "dough";
import { Ask, BATCH, Is, SCRATCH, SLOTS, Trait } from "./asks.ts";

// JavaScript's objects stay in Bun's heap, and are known here by number.

export type JS = unknown;
export const enum O {
  Extensible = 1,
  Declared = 2,
}

export abstract class JSObject {
  flags: u16 = 0;
}

/** What is known of an object of either side. */
export class Thing extends JSObject {
  /** What guest or instance have put aside, and the items of what is being made or looked at. */
  held: JS = undefined;
  items: (JS | Empty)[] = [];
  body: Native | null = null;
  isChanged = false;
  constructor(
    /** 0 until JavaScript gets it. */
    public id: u32,
    public is: Is,
  ) {
    super();
  }
}

export class Fitted extends JSObject implements Staged {
  spill: Thing | null = null;
}

export class JSSymbol {
  constructor(readonly id: u32) {}
}

export class JSBigInt {
  constructor(
    readonly word: u64,
    readonly fitsUnsigned: boolean,
    readonly fitsSigned: boolean,
    /** Of one that fits neither. */
    readonly large: Thing | null,
  ) {}
}

export class Cache {
  id: int = -1;
  constructor(readonly key: string) {}
}

export const stack: Stack = newStack(SLOTS);
stackReady(stack, 0, SLOTS);
export const scratch = new Uint8Array(SCRATCH);

export class Args implements Value {
  constructor(
    readonly base: u32,
    readonly length: u32,
  ) {}

  at(i: u32): JS {
    return i < this.length ? stack[this.base + i] : undefined;
  }
}

export type Native = (self: JS, args: Args, newTarget: JSObject | undefined) => JS;
export type FieldReader = (o: JSObject, field: u32) => JS | Empty;
export type FieldWriter = (o: JSObject, field: u32, value: JS) => void;
export type CellReader = (cell: JS, at: u32) => JS | Empty;
export type CellHandler = (cell: JS, how: u8, at: u32, a: JS, b: JS) => JS;
export type Resume = (value: JS, rejected: boolean) => void;

let isModel = false;

// ── asking ──

export let tooDeep: JS = undefined;

function send<A>(what: Ask, base: u32, operands: A): i32 {
  let top = base;
  for (const v of operands) stack[top++] = v;
  stackInUse(stack, Math.max(top, base + 2));
  return askBun(what | (base << 8) | ((top - base) << 26));
}

/** It runs nothing of the program. */
export function quietly<A>(what: Ask, ...operands: A): JS {
  const base = stackUsed(stack);
  check(send(what, base, operands) === 0);
  if (isModel) comeInQuietly();
  stackInUse(stack, base);
  return stack[base];
}

export function ask<A>(what: Ask, ...operands: A): JS {
  const base = stackUsed(stack), how = send(what, base, operands);
  if (isModel) comeIn();
  stackInUse(stack, base);
  if (how !== 0) throw how < 0 ? tooDeep : stack[base];
  return stack[base];
}

export function keyOf(c: Cache): int {
  return c.id >= 0 ? c.id : (c.id = 0 + (quietly(Ask.Key, c.key) as int));
}

// ── how bridge.ts comes in ──

function comeInQuietly(): void {
  takeText(0, 0, false), takeLongText(0, 0, 0, false), takeThing(0, 0, 0), takeOurs(0, 0), takeBigInt(0, 0, 0, 0), describe(0), giveLongText(0, 0), giveItems(0, 0, 0);
  becomes(0, 0), takeItems(0, 0, 0), takeNumbers(0, 0), takeRoom(0, 0), release(0), forgetBytes(0), isForgotten(0), collect();
}

function comeIn(): void {
  comeInQuietly();
  enterDoor(0, 0, 0), admit(0, 0), readField(0, 0, 0), writeField(0, 0, 0), goOn(0, 0, false);
}

/** JavaScript's own, by number. And those that are native, which JavaScript has something for. */
let theirs = weak<Thing>(1024);
let symbols = weak<JSSymbol>(1024);
const ours: (JSObject | null)[] = [null];
const unused: u32[] = [];

/** The bridge writes the numbers, and how many there are. The first stays empty. */
class Room extends JSObject {
  readonly numbers: number[] = [];
}
export const rooms = [new Room(), new Room(), new Room(), new Room()];

export function takeRoom(slot: u32, nth: u32): void {
  "use entry";
  extend(rooms[nth].numbers, BATCH, 0.5);
  stack[slot] = rooms[nth];
}

export function placeOfScratch(): number {
  "use entry";
  isModel = false;
  return addressOf(scratch);
}

/** The bridge has seen to it that it is not too long. */
function textIn(bytes: Uint8Array, isWide: boolean): string {
  try {
    return isWide ? utf16(bytes) : latin1(bytes);
  } catch {
    return arbitrary<string>();
  }
}

export function takeText(slot: u32, length: u32, isWide: boolean): void {
  "use entry";
  stack[slot] = textIn(scratch.subarray(0, isWide ? length * 2 : length), isWide);
}

export function takeLongText(slot: u32, address: number, length: u32, isWide: boolean): void {
  "use entry";
  stack[slot] = textIn(bytesAt(address, isWide ? length * 2 : length), isWide);
}

function longer<T>(table: Weak<T>, id: u32): Weak<T> {
  const more = weak<T>(id * 2);
  for (let i = 0; i < table.length; i++) more[i] = table[i];
  return more;
}

export function takeThing(slot: u32, id: u32, traits: u8): void {
  "use entry";
  if (id >= theirs.length) (theirs = longer<Thing>(theirs, id)), (symbols = longer<JSSymbol>(symbols, id));
  if (traits === Trait.Symbol) return void (stack[slot] = symbols[id] ??= new JSSymbol(id));
  const it = (theirs[id] ??= new Thing(id, Is.Theirs));
  it.flags = traits;
  stack[slot] = it;
}

export function takeOurs(slot: u32, id: u32): void {
  "use entry";
  stack[slot] = ours[id]!;
}

/** If it fits neither, the slot has what stands for it. */
export function takeBigInt(slot: u32, low: u32, high: u32, fits: u8): void {
  "use entry";
  stack[slot] = new JSBigInt(wrapU64(u64(high) << 32n) | u64(low), (fits & 1) !== 0, (fits & 2) !== 0, fits === 0 ? (stack[slot] as Thing) : null);
}

export function thingOf(o: JSObject): Thing {
  return o instanceof Thing ? o : ((o as Fitted).spill ??= new Thing(0, Is.NewInstance));
}

function describeText(s: string): number {
  const isWide = withUnits(s, bytes => false, units => true);
  if (s.length * 2 < SCRATCH - 8) isWide ? storeUtf16(scratch, 0, s) : storeLatin1(scratch, 0, s);
  return s.length * 16 + (isWide ? Is.Wide : Is.Narrow);
}

export function describe(slot: u32): number {
  "use entry";
  const v = stack[slot];
  if (typeof v === "string") return describeText(v);
  if (v instanceof JSSymbol) return v.id * 16 + Is.Theirs;
  if (v instanceof JSBigInt) {
    if (v.large !== null) return v.large.id * 16 + Is.Theirs;
    for (let i = 0; i < 8; i++) scratch[i] = int((v.word >> u64(i * 8)) & 255n) & 255;
    return v.fitsUnsigned ? Is.Unsigned : Is.Signed;
  }
  if (!(v instanceof JSObject)) return Is.Nothing;
  const it = thingOf(v);
  if (it.is === Is.NewList || it.is === Is.NewObject || it.is === Is.NewRecord) return it.items.length * 16 + it.is;
  if (it.id === 0) {
    it.id = unused.pop() ?? ours.push(null) - 1;
    ours[it.id] = v;
  }
  return it.id * 16 + it.is;
}

export function giveLongText(slot: u32, address: number): void {
  "use entry";
  const s = stack[slot] as string;
  if (withUnits(s, bytes => false, units => true)) storeUtf16(bytesAt(address, s.length * 2), 0, s);
  else storeLatin1(bytesAt(address, s.length), 0, s);
}

export function giveItems(slot: u32, from: u32, to: u32): void {
  "use entry";
  const it = stack[slot] as Thing, end = Math.min(it.items.length, from + BATCH);
  for (let i = from; i < end; i++) stack[to + i - from] = it.items[i] as JS;
}

export function takeItems(slot: u32, from: u32, count: u32): void {
  "use entry";
  const it = stack[slot] as Thing;
  for (let i = 0; i < count; i++) it.items.push(stack[from + i]);
}

export function takeNumbers(slot: u32, count: u32): void {
  "use entry";
  const it = stack[slot] as Thing;
  for (let i = 0; i < count; i++) it.items.push(floatOf(load64(scratch, i * 8)));
}

/** JavaScript has made it. */
export function becomes(slot: u32, id: u32): void {
  "use entry";
  const it = stack[slot] as Thing;
  if (id >= theirs.length) (theirs = longer<Thing>(theirs, id)), (symbols = longer<JSSymbol>(symbols, id));
  theirs[id] = it;
  it.id = id;
  it.is = Is.Theirs;
}

export function release(id: u32): void {
  "use entry";
  const o = ours[id];
  if (o === null) return;
  thingOf(o).id = 0;
  ours[id] = null;
  unused.push(id);
}

export function isForgotten(id: u32): boolean {
  "use entry";
  return id >= theirs.length || (theirs[id] == null && symbols[id] == null);
}

export function collect(): void {
  "use entry";
  collectGarbage();
}

/** True if it has thrown. What it returns or throws is at `at`. */
function outcome(at: u32, run: () => JS): boolean {
  "use inline";
  try {
    stack[at] = run();
    return false;
  } catch (e) {
    stack[at] = e;
    return true;
  }
}

/** From `base` on: `this`, `new.target`, the arguments. */
export function enterDoor(id: u32, base: u32, count: u32): boolean {
  "use entry";
  const body = (ours[id] as Thing).body!;
  return outcome(base, () => body(stack[base], new Args(base + 2, count), stack[base + 1] as JSObject | undefined));
}

export class Declared {
  constructor(
    readonly read: FieldReader,
    readonly write: FieldWriter,
  ) {}
}
export const declared = new Map<int, Declared>();

export function readField(slot: u32, final: u32, field: u32): void {
  "use entry";
  const o = stack[slot] as Fitted;
  check(finalOf(o) === final);
  stack[slot] = declared.get(final)!.read(o, field) as JS;
}

export function writeField(slot: u32, final: u32, field: u32): boolean {
  "use entry";
  const o = stack[slot] as Fitted, c = declared.get(final)!;
  check(finalOf(o) === final);
  return outcome(slot, () => void c.write(o, field, stack[slot + 1]));
}

const waiting = new Map<int, Resume>();
let waits: int = 0;

export function wait(resume: Own<Resume>): int {
  waiting.set((waits = (waits + 1) & 0x7fffffff), resume);
  return waits;
}

export function goOn(id: u32, slot: u32, rejected: boolean): boolean {
  "use entry";
  const resume = waiting.get(id)!;
  waiting.delete(id);
  return outcome(slot, () => void resume(stack[slot], rejected));
}

export function functionOf(name: string, arity: u8, body: Own<Native>): Thing {
  const f = new Thing(0, Is.NewFunction);
  f.flags = Trait.Function;
  f.body = body;
  f.items.push(name, arity, originOf(f.body));
  return f;
}

/** The slot gets its door. */
export function admit(slot: u32, address: number): boolean {
  "use entry";
  tooDeep ??= quietly(Ask.Error, "Maximum call stack size exceeded.", 1);
  const door = welcomeAt<Native>(address);
  if (door !== null) stack[slot] = functionOf("enter", 2, door);
  return door !== null;
}

export class Shown {
  constructor(
    readonly bytes: Uint8Array,
    readonly kind: u8,
  ) {}
}
/** The bytes that JavaScript has a buffer for, by number, and the number by address. */
export const shown = new Map<int, Shown>();
export const faces = new Map<number, int>();

export function forgetBytes(number: u32): void {
  "use entry";
  const it = shown.get(number);
  if (it !== undefined && faces.get(addressOf(it.bytes)) === number) faces.delete(addressOf(it.bytes));
  shown.delete(number);
}
