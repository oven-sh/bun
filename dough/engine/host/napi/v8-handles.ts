"use dough";
// What the inline functions of v8.h read and write, from V8Isolate.h, V8HandleScope.cpp and shim/
import { bitsOf, check, copyFixed, floatOf, isInt32, stack, stackInUse, stackUsed, u64, wrapU64 } from "dough";
import { foreignView } from "dough/foreign";
import type { JS } from "../../index.ts";
import { local } from "./env.ts";
import { others, top } from "./handles.ts";
import { allocate, at, C, Common, libc, low, peek, peek32, poke, poke32 } from "./memory.ts";

export const enum Isolate {
  Next = 560,
  Limit = 568,
  Level = 576,
  Preserved = 680,
  Undefined = 688,
  Null = 704,
  True = 712,
  False = 720,
  NoText = 728,
  MapOfMaps = 768,
  StringMap = 784,
  ObjectMap = 800,
  NumberMap = 816,
  OddballMap = 832,
  Oddballs = 896,
  HeapProfiler = 1088,
  Size = 1104,
}

/** A `Local` is the address of a slot. What is no small integer has the address of its map in it. */
const enum Cell {
  Map = 8,
  Contents = 16,
  /** Twice its number, and 1 for one that lasts */
  Place = 24,
  Size = 32,
}

export const NOTHING = 1n;
const ODDBALLS: readonly JS[] = [undefined, null, true, false];
const KIND = 40;
const IN_A_ROW = 512;
const MOST = 1 << 26;

export let isolate: u64 = 0n;
let values: Stack = stack(0);
/** For each, how many handles of N-API there were */
const since: u32[] = [];
const rows: u64[] = [];
const lasting: JS[] = [];
const lastingRows: u64[] = [];
const vacant: u32[] = [];
/** The last slot that the addon fills by itself */
let granted: u64 = 0n;
/** For each call that is under way, the slot for the result and a cell to rescue it to */
const results: u64[] = [];

const tagged = (address: u64): u64 => address | 1n;
export const small = (n: i32): u64 => u64(n >>> 0) << 32n;
export const mapOfObjects = (): u64 => tagged(at(isolate, Isolate.ObjectMap));

function cellIn(all: u64[], place: u32, lasts: u32): u64 {
  while (place >>> 9 >= all.length) {
    const row = allocate(local.common, u64(IN_A_ROW * Cell.Size));
    for (let i = 0; i < IN_A_ROW; i++) poke32(row, i * Cell.Size + Cell.Place, ((all.length * IN_A_ROW + i) * 2 + lasts) >>> 0);
    all.push(row);
  }
  return at(all[place >>> 9], (place & 511) * Cell.Size);
}

function rootOf(v: JS): u32 {
  return v === undefined ? Isolate.Undefined : v === null ? Isolate.Null : v === true ? Isolate.True : v === false ? Isolate.False : 0;
}

function fill(cell: u64, v: JS): u64 {
  const root = rootOf(v);
  if (root !== 0) {
    poke(cell, 0, peek(isolate, root));
  } else if (typeof v !== "number") {
    const place = peek32(cell, Cell.Place);
    if ((place & 1) === 0) values[place >>> 1] = v;
    else lasting[place >>> 1] = v;
    poke(cell, 0, tagged(at(cell, Cell.Map)));
    poke(cell, Cell.Map, tagged(at(isolate, typeof v === "string" ? Isolate.StringMap : Isolate.ObjectMap)));
  } else if (isInt32(v)) {
    poke(cell, 0, small(v));
  } else {
    poke(cell, 0, tagged(at(cell, Cell.Map)));
    poke(cell, Cell.Map, tagged(at(isolate, Isolate.NumberMap)));
    poke(cell, Cell.Contents, bitsOf(v));
  }
  return cell;
}

export function untagged(word: u64): JS {
  if ((word & 1n) === 0n) return low(word >> 32n) | 0;
  if (word === NOTHING) return undefined;
  const object = word - 1n;
  const map = low(wrapU64(peek(object) - isolate)) - 1;
  if (map === Isolate.NumberMap) return floatOf(peek(object, Cell.Contents - Cell.Map));
  if (map === Isolate.OddballMap) return ODDBALLS[Math.trunc((low(wrapU64(object - isolate)) - Isolate.Oddballs) / 48)];
  const place = peek32(object, Cell.Place - Cell.Map);
  return (place & 1) === 0 ? values[place >>> 1] : lasting[place >>> 1];
}

export function valueIn(slot: u64): JS {
  return slot === 0n ? undefined : untagged(peek(slot));
}

function grow(): void {
  "use cold";
  const old = values;
  check(old.length < MOST);
  values = stack(old.length * 2);
  copyFixed(values, 0, old, 0, stackUsed(old));
}

function limitTo(address: u64): void {
  poke(isolate, Isolate.Next, address);
  poke(isolate, Isolate.Limit, address);
}

/** There never seems to be room, so that scopes tell of their ends. */
function newCell(): u64 {
  const place = stackUsed(values);
  if (place >= values.length) grow();
  values[place] = undefined;
  stackInUse(values, place + 1);
  since.push((others.latest = top()));
  const cell = cellIn(rows, place, 0);
  limitTo(at(cell, 8));
  return cell;
}

export function localOf(v: JS): u64 {
  const root = rootOf(v);
  return root === 0 ? fill(newCell(), v) : at(isolate, root);
}

export function taggedOf(v: JS): u64 {
  return typeof v === "number" && isInt32(v) ? small(v) : peek(localOf(v));
}

function isIn(word: u64, holds: (place: u32) => boolean): boolean {
  if ((word & 1n) === 0n || word === NOTHING || peek(word - 1n) === tagged(at(isolate, Isolate.OddballMap))) return false;
  return holds(peek32(word - 1n, Cell.Place - Cell.Map));
}

function rescue(goes: (place: u32) => boolean): void {
  for (let i = 0; i < results.length; i += 2) if (isIn(peek(results[i]), goes)) poke(results[i], 0, peek(fill(results[i + 1], valueIn(results[i]))));
}

/** To what the limit was */
export function cutBack(limit: u64): void {
  const count = Math.min(limit === 0n ? 0 : (peek32(limit, Cell.Place - 8) >>> 1) + 1, since.length);
  rescue(place => (place & 1) === 0 && place >>> 1 >= count);
  if (granted !== 0n && peek32(granted, Cell.Place) >>> 1 >= count) granted = 0n;
  stackInUse(values, count);
  since.length = count;
  others.latest = count === 0 ? 0 : since[count - 1];
  limitTo(limit);
}

function dropSince(place: u32): void {
  let count = since.length;
  while (count > 0 && since[count - 1] > place) count--;
  cutBack(count === 0 ? 0n : at(cellIn(rows, count - 1, 0), 8));
}

export function currentLimit(): u64 {
  return peek(isolate, Isolate.Limit);
}

export function expectResult(slot: u64): void {
  results.push(slot, fill(newCell(), 0));
}

export function takeResult(): JS {
  const slot = results[results.length - 2];
  results.length -= 2;
  return valueIn(slot);
}

function settleGrant(): void {
  if (granted !== 0n && isIn(peek(granted), place => (place & 1) !== 0)) fill(granted, valueIn(granted));
  granted = 0n;
}

export function extend(): u64 {
  settleGrant();
  granted = fill(newCell(), 0);
  poke(isolate, Isolate.Next, granted);
  return granted;
}

/** `v8::HandleScope` */
const enum Scope {
  Isolate = 0,
  Next = 8,
  Limit = 16,
  Escape = 24,
}

export function openScope(scope: u64): u64 {
  poke(scope, Scope.Isolate, isolate);
  poke(scope, Scope.Next, peek(isolate, Isolate.Next));
  poke(scope, Scope.Limit, currentLimit());
  poke32(isolate, Isolate.Level, (peek32(isolate, Isolate.Level) + 1) >>> 0);
  return 0n;
}

export function closeScope(scope: u64): u64 {
  poke32(isolate, Isolate.Level, (peek32(isolate, Isolate.Level) - 1) >>> 0);
  cutBack(peek(scope, Scope.Limit));
  return 0n;
}

export function openEscapable(scope: u64): u64 {
  poke(scope, Scope.Escape, fill(newCell(), 0));
  return openScope(scope);
}

/** 0 the second time */
export function escape(scope: u64, slot: u64): u64 {
  const cell = peek(scope, Scope.Escape);
  poke(scope, Scope.Escape, 0n);
  return cell === 0n ? 0n : fill(cell, valueIn(slot));
}

export function lastingOf(v: JS): u64 {
  return fill(cellIn(lastingRows, vacant.pop() ?? lasting.push(undefined) - 1, 1), v);
}

export function dispose(cell: u64): void {
  const own = peek32(cell, Cell.Place);
  if (own >>> 1 >= lasting.length || cellIn(lastingRows, own >>> 1, 1) !== cell) return;
  settleGrant();
  rescue(place => place === own);
  fill(cell, undefined);
  lasting[own >>> 1] = undefined;
  vacant.push(own >>> 1);
}

export function openIsolate(): void {
  const it = (local.isolate = isolate = allocate(local.common, u64(Isolate.Size)));
  values = stack(1024);
  others.drop = dropSince;
  [0x80, 0x7f, 0x80, 0x82, 0x83].forEach((type, i) => {
    poke(it, Isolate.MapOfMaps + i * 16, tagged(at(it, Isolate.MapOfMaps)));
    foreignView(at(it, Isolate.MapOfMaps + i * 16 + 12), 1)[0] = type;
  });
  [4, 3, 99, 98].forEach((kind, i) => {
    const oddball = at(it, Isolate.Oddballs + i * 48);
    poke(oddball, 0, tagged(at(it, Isolate.OddballMap)));
    poke(oddball, KIND, small(kind));
    poke(it, i === 0 ? Isolate.Undefined : Isolate.Undefined + (i + 1) * 8, tagged(oddball));
  });
  poke(it, Isolate.Preserved, peek(it, Isolate.Undefined));
  poke(it, Isolate.NoText, peek(lastingOf("")));
  libc(local.common, C.SetLocal, u64(peek32(local.common, Common.Key)), it);
}
