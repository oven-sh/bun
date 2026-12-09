"use dough";
// A `napi_value` is a number, or else the place of the value: in the table, or among the registers if it is an argument.
import { bitsOf, check, copyFixed, floatOf, isInt32, stack, stackInUse, stackUsed, u64, wrapU64 } from "dough";
import * as E from "../../index.ts";
import type { JS } from "../../index.ts";
import { low } from "./memory.ts";

export const INTEGER = 0xfffe000000000000n;
export const FRACTION = 0x0002000000000000n;
export const UNDEFINED = 0x10n;
export const NULL = 0x20n;
export const FALSE = 0x30n;
export const TRUE = 0x40n;
const FIRST = 5;
const MOST = 1 << 26;

let table: Stack = stack(0);

export function openTable(): void {
  table = stack(4096);
  table[1] = undefined;
  table[2] = null;
  table[3] = false;
  table[4] = true;
  stackInUse(table, FIRST);
}

function grow(): void {
  "use cold";
  const old = table;
  check(old.length < MOST);
  table = stack(old.length * 2);
  copyFixed(table, 0, old, 0, stackUsed(old));
  stackInUse(table, stackUsed(old));
}

export function top(): u32 {
  "use inline";
  return stackUsed(table);
}

export function isInUse(): boolean {
  return stackUsed(table) > FIRST;
}

/** For a call of an addon. The result is for `backTo`. */
export function begin(): u32 {
  const place = top();
  pushed(undefined);
  return place;
}

/** What has been made by way of V8's API goes with the scope that it has been made in. */
export const others = { latest: 0 as u32, drop: null as ((place: u32) => void) | null };

export function backTo(place: u32): void {
  "use inline";
  stackInUse(table, place);
  if (place < others.latest) others.drop!(0 + place);
}

export function valueAt(place: u32): JS {
  "use inline";
  return table[place];
}

export function putAt(place: u32, v: JS): u64 {
  table[place] = v;
  return u64(place) << 4n;
}

/** The place of the first */
export function pushThree(a: JS, b: JS, c: JS): u32 {
  "use inline";
  const place = stackUsed(table);
  if (place + 3 > table.length) grow();
  table[place] = a;
  table[place + 1] = b;
  table[place + 2] = c;
  stackInUse(table, place + 3);
  return place;
}

export function pushed(v: JS): u64 {
  const place = stackUsed(table);
  if (place >= table.length) grow();
  table[place] = v;
  stackInUse(table, place + 1);
  return u64(place) << 4n;
}

export function ofInteger(n: i32): u64 {
  "use inline";
  return INTEGER | u64(n >>> 0);
}

export function ofNumber(n: number): u64 {
  return isInt32(n) ? ofInteger(n) : wrapU64(bitsOf(n) + FRACTION);
}

export function ofRegister(place: u32): u64 {
  "use inline";
  return (u64(place) << 4n) | 8n;
}

export function handleOf(v: JS): u64 {
  return typeof v === "number" ? ofNumber(v) : pushed(v);
}

export function valueOf(handle: u64): JS {
  "use inline";
  if (handle >= INTEGER) return low(handle) | 0;
  if (handle >= FRACTION) return floatOf(handle - FRACTION);
  return (handle & 8n) !== 0n ? E.stack[low(handle >> 4n)] : table[low(handle >> 4n)];
}
