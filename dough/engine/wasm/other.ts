"use dough";
import { atomicAdd, atomicExchange, atomicLoad, bitOf, compareExchange, copyFixed, fixed, int, mulHigh, notify } from "dough";
import { u64, waitFor, wrapU64 } from "dough";
import type { JS } from "../index.ts";
import { accessVector, bytesAccessed, collected, extended, Instance, isRef, loadSized, low, Machine, MemoryObject, pagesOf, outOfBounds, Prefix } from "./index.ts";
import { nullAsNonNull, signExtended, storeSized, T, TableObject, trap } from "./index.ts";

/** What does not fit is out of bounds anyhow. */
function amount(word: u64, is64: boolean): int {
  return !is64 ? low(word) : word > 0x1000000000000n ? 0x1000000000000 : int(word);
}

export function outOfTable(): never {
  "use cold";
  "use noinline";
  trap("Out of bounds table access");
}

export function copyMemory(to: MemoryObject, at: int, from: MemoryObject, start: int, count: int): void {
  "use noinline";
  if (at + count > to.size() || start + count > from.size()) outOfBounds();
  if (to.block === from.block) to.block.bytes.copyWithin(at, start, start + count);
  else to.block.bytes.set(from.block.bytes.subarray(start, start + count), at);
}

export function fillMemory(to: MemoryObject, at: int, value: u8, count: int): void {
  "use noinline";
  if (at + count > to.size()) outOfBounds();
  to.block.bytes.fill(value, at, at + count);
}

export function initMemory(instance: Instance, to: MemoryObject, at: int, segment: u32, start: int, count: int): void {
  if (at + count > to.size() || start + count > instance.dataLengths[segment]) outOfBounds();
  const first = instance.module.data[segment].start + start;
  to.block.bytes.set(instance.module.bytes.subarray(first, first + count), at);
}

export function initTable(to: TableObject, at: int, from: Fixed<JS>, start: int, count: int): void {
  if (at + count > to.size() || start + count > from.length) outOfTable();
  for (let i = 0; i < count; i++) to.put(at + i, from[start + i]);
}

function copyTable(to: TableObject, at: int, from: TableObject, start: int, count: int): void {
  if (at + count > to.size() || start + count > from.size()) outOfTable();
  if (at <= start) for (let i = 0; i < count; i++) to.put(at + i, from.at(start + i));
  else for (let i = count - 1; i >= 0; i--) to.put(at + i, from.at(start + i));
}

function fillTable(to: TableObject, at: int, value: JS, count: int): void {
  if (at + count > to.size()) outOfTable();
  for (let i = 0; i < count; i++) to.put(at + i, value);
}

function within(table: TableObject, word: u64): u32 {
  const i = amount(word, table.is64);
  if (i >= table.size()) outOfTable();
  return i;
}

function wideArithmetic(op: u32, words: Fixed<u64>, at: u32): void {
  const [a, b] = [words[at], words[at + 1]];
  if (op >= 21) {
    const excess = op === 22 ? 0n : wrapU64((a >> 63n) * b + (b >> 63n) * a);
    words[at] = wrapU64(a * b);
    words[at + 1] = wrapU64(mulHigh(a, b) - excess);
    return;
  }
  const [c, d] = [words[at + 2], words[at + 3]];
  words[at] = op === 19 ? wrapU64(a + c) : wrapU64(a - c);
  words[at + 1] = op === 19 ? wrapU64(b + d + (words[at] < a ? 1n : 0n)) : wrapU64(b - d - (a < c ? 1n : 0n));
}

function bulk(m: Machine, instance: Instance, op: u32, a: u32, b: u32, at: u32): void {
  const [x, y, z] = [m.words[at], m.words[at + 1], m.words[at + 2]];
  if (op === 8) return initMemory(instance, instance.memories[b], amount(x, instance.memories[b].limits.is64), a, low(y), low(z));
  if (op === 9) return void (instance.dataLengths[a] = 0);
  if (op === 10 || op === 11) {
    const [to, from] = [instance.memories[a], instance.memories[b]];
    const is64 = to.limits.is64;
    if (op === 11) return fillMemory(to, amount(x, is64), low(y) & 255, amount(z, is64));
    return copyMemory(to, amount(x, is64), from, amount(y, from.limits.is64), amount(z, is64 && from.limits.is64));
  }
  if (op === 12) return initTable(instance.tables[b], amount(x, instance.tables[b].is64), instance.elements[a], low(y), low(z));
  if (op === 13) return void (instance.elements[a] = fixed<JS>(0, null));
  if (op >= 19) return wideArithmetic(op, m.words, at);
  const table = instance.tables[a];
  if (op === 14) return copyTable(table, amount(x, table.is64), instance.tables[b], amount(y, instance.tables[b].is64), amount(z, table.is64 && instance.tables[b].is64));
  if (op === 17) return fillTable(table, amount(x, table.is64), m.refs[at + 1], amount(z, table.is64));
  m.words[at] = extended(op === 16 ? table.size() : table.enlarge(amount(y, table.is64), m.refs[at]));
}

export function readGlobal(m: Machine, instance: Instance, i: u32, at: u32): void {
  const g = instance.module.globals[i];
  if (g.place >= 0) return copyFixed(m.words, at, instance.words, g.place, g.type === T.V128 ? 2 : 1);
  const cell = instance.globals[i];
  if (isRef(g.type)) return void (m.refs[at] = cell.ref);
  m.words[at] = cell.low;
  if (g.type === T.V128) m.words[at + 1] = cell.high;
}

export function writeGlobal(m: Machine, instance: Instance, i: u32, at: u32): void {
  const g = instance.module.globals[i];
  if (g.place >= 0) return copyFixed(instance.words, g.place, m.words, at, g.type === T.V128 ? 2 : 1);
  if (isRef(g.type)) return instance.hold(i, m.refs[at]);
  const cell = instance.globals[i];
  cell.low = m.words[at];
  cell.high = m.words[at + 1];
}

/** The operands are in the registers from `at` on, and there the results go. */
export function other(m: Machine, instance: Instance, op: u32, a: u32, b: u32, at: u32): void {
  "use noinline";
  if (op >= Prefix.Gc && op < Prefix.Misc) return collected(m, instance, op - Prefix.Gc, a, b, at);
  m.uses(at + 3);
  if (op >= Prefix.Misc) return bulk(m, instance, op - Prefix.Misc, a, b, at);
  if (op === 0x23) return readGlobal(m, instance, a, at);
  if (op === 0x24) return writeGlobal(m, instance, a, at);
  if (op === 0x25) m.refs[at] = instance.tables[a].at(within(instance.tables[a], m.words[at]));
  else if (op === 0x26) instance.tables[a].put(within(instance.tables[a], m.words[at]), m.refs[at + 1]);
  else if (op === 0x3f) m.words[at] = u64(pagesOf(instance.memories[a]) >>> 0);
  else if (op === 0x40) m.words[at] = extended(instance.memories[a].enlarge(amount(m.words[at], instance.memories[a].limits.is64)));
  else if (op === 0xd0) m.refs[at] = null;
  else if (op === 0xd1) m.words[at] = m.refs[at] === null ? 1n : 0n;
  else if (op === 0xd2) m.refs[at] = instance.funcs[a];
  else if (op === 0xd3) m.words[at] = u64(bitOf(m.refs[at] === m.refs[at + 1]));
  else if (m.refs[at] === null) nullAsNonNull();
}

/** From 0x28 on. */
const SIZES = [4, 8, 4, 8, 1, 1, 2, 2, 1, 1, 2, 2, 4, 4, 4, 8, 4, 8, 1, 2, 1, 2, 4];
const ATOMIC_SIZES = [4, 8, 1, 2, 1, 2, 4];

function sizeOf(op: u32): int {
  if (op < Prefix.Simd) return SIZES[op - 0x28];
  if (op >= Prefix.Atomic) return op < Prefix.Atomic + 3 ? (op === Prefix.Atomic + 2 ? 8 : 4) : ATOMIC_SIZES[(op - Prefix.Atomic - 0x10) % 7];
  return bytesAccessed(op - Prefix.Simd);
}

function waited(memory: MemoryObject, address: int, log2: Int<2, 3>, expected: u64, nanoseconds: u64): u64 {
  if (!memory.limits.isShared) outOfBounds();
  const outcome = waitFor(memory.block.share(), address, log2, expected, nanoseconds >> 63n === 0n ? Number(nanoseconds) / 1e6 : Infinity);
  return outcome === "ok" ? 0n : outcome === "not-equal" ? 1n : 2n;
}

/** and, or, xor */
function combined(bytes: Uint8Array, address: int, log2: Int<0, 3>, how: int, x: u64): u64 {
  for (;;) {
    const old = atomicLoad(bytes, address, log2);
    if (compareExchange(bytes, address, log2, old, how === 0 ? old & x : how === 1 ? old | x : old ^ x) === old) return old;
  }
}

/** What it returns. */
export function atomic(memory: MemoryObject, op: u32, address: int, size: int, x: u64, y: u64): u64 {
  if (address % size !== 0) trap("Unaligned memory access");
  const log2 = 31 - Math.clz32(size);
  const bytes = memory.block.bytes;
  const value = x & (0xffffffffffffffffn >> u64(64 - size * 8));
  if (op === 0) return u64(notify(bytes, address, low(x)));
  if (op < 3) return waited(memory, address, op + 1, value, y);
  if (op < 0x17) return atomicLoad(bytes, address, log2);
  if (op >= 0x48) return compareExchange(bytes, address, log2, value, y);
  if (op < 0x1e || op >= 0x41) return atomicExchange(bytes, address, log2, value);
  if (op < 0x2c) return atomicAdd(bytes, address, log2, op < 0x25 ? value : wrapU64(0n - value));
  return combined(bytes, address, log2, Math.trunc((op - 0x2c) / 7), value);
}

export function atomicAt(memory: MemoryObject, op: u32, address: int, size: int, x: u64, y: u64): u64 {
  "use noinline";
  if (address + size > memory.size()) outOfBounds();
  return atomic(memory, op, address, size, x, y);
}

export function access(m: Machine, memory: MemoryObject, op: u32, lane: u8, offset: u64, at: u32): void {
  "use noinline";
  const size = sizeOf(op);
  const address = amount(m.words[at], memory.limits.is64) + amount(offset, true);
  if (op >= Prefix.Atomic) return void (m.words[at] = atomicAt(memory, op - Prefix.Atomic, address, size, m.words[at + 1], m.words[at + 2]));
  if (address + size > memory.size()) outOfBounds();
  const bytes = memory.block.contents();
  if (op >= Prefix.Simd) return accessVector(bytes, address, op - Prefix.Simd, lane, m.words, at);
  if (op >= 0x36) return storeSized(bytes, address, size, m.words[at + 1]);
  const x = loadSized(bytes, address, size);
  m.words[at] = op >= 0x2c && (op & 1) === 0 ? signExtended(x, size) : x;
}
