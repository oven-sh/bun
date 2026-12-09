// Made by tools/from-rust/cc.sh.
import { i64, int, wrapU64 } from "dough";
import { filled } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { positionFrom, remove } from "../rust/lists.ts";
import { maxI64, usizeOf } from "../rust/integers.ts";
import { ADD, AND } from "./constants.ts";
import { I32 } from "./constants-2.ts";
import { RP } from "./constants-3.ts";
import { TF_SPREADS, T_INT, T_UINT, V128 } from "./constants-4.ts";
import { DynRegisters } from "./abstract.ts";
import { Arch } from "./records.ts";
import { Ex } from "./records-2.ts";
import { Kept } from "./records-4.ts";
import { Tu } from "./records-7.ts";
import { SHUFFLE_BY_VECTOR_TABLE } from "./tables.ts";
import { neon } from "./vector-arm64.ts";
import { bitwise, vectorX64X64Sse } from "./vector-x64.ts";
import { lanesRepeated, tuSameBits, tuValueOfBytes } from "./vector-lanes.ts";
import { tokK } from "./lex.ts";
import { shuffle16Bytes, shuffleWide } from "./vector-shuffle.ts";
import { tuEval } from "./stmt.ts";
import { nodeImm } from "./ir.ts";
import {
  addressOfVector,
  elementAt,
  inRegister,
  keepVector,
  partOf,
  registers,
  sizeOfParts,
  tuBytesOf,
  vectorFrom,
  vectorLike,
  vectorOfParts,
} from "./vector.ts";
import { tuBytesOfConstant } from "./vector-2.ts";
import { err } from "./pp.ts";
import { addOff, escapes, iconst, isConst, memx, rvx } from "./expr.ts";
import { addressOfTemp, bin, isSimple, rv, tuCopy } from "./expr-2.ts";
import { conv, ptrAdd } from "./expr-3.ts";
import { constInt } from "./expr-6.ts";
import { arrayOf, cloneType, isInt, isVector, ptrTo } from "./types.ts";
import { arg, endOfArg } from "./builtin.ts";

/** Each source counts as large as the largest. */
export function shuffle(tu: Tu, sources: Kept[], order: i32[], to: u32): Ex {
  const sizes = (): Gc<u32[]> => {
    const all: Gc<u32[]> = [];
    for (const item of sources) {
      all.push(int(tu.types[item.ty >>> 2].size & 0xffffffffn));
    }
    return all;
  };
  const all = sizes();
  let sum: u32 = 0;
  for (const item of all) {
    sum = Math.max(sum, item);
  }
  const all2 = sizes();
  let sum2: u32 = 0xffffffff;
  for (const item of all2) {
    sum2 = Math.min(sum2, item);
  }
  const size = order.length;
  const all3: Gc<Bytes[]> = [];
  let found: boolean = true;
  for (const item of sources) {
    const x: Bytes | null = item.isAddress ? null : tuBytesOfConstant(tu, item.n);
    if (x !== null) all3.push(x);
    if (x === null) {
      found = false;
      break;
    }
  }
  if (found) {
    const byte = (given: i32): u8 => all3[0 + Math.trunc(Math.max(given, 0) / sum)][Math.max(given, 0) % sum];
    const all4 = new Buf();
    for (const item of order) {
      all4.push(byte(item));
    }
    all4.resize(Math.max(all4.length, 4), 0);
    const each = Math.min(all4.length >>> 0, 16);
    const count = Math.trunc((all4.length + 16 - 1) / 16);
    const all5: Gc<u32[]> = [];
    for (let i = 0; i < count; i++) {
      const it = all4.room.subarray(i * 16, Math.min(i * 16 + 16, all4.length));
      const it2 = it;
      all5.push(tuValueOfBytes(tu, inRegister(each), it2));
    }
    return vectorOfParts(tu, to, all5, Math.min(each, size));
  }
  let each: u32 = sizeOfParts(tu, to);
  while (each > 16) {
    const parts: Gc<u32[]> = [];
    const count = 0 + Math.trunc(sum / each);
    const size2 = each;
    const count2 = Math.trunc((order.length + size2 - 1) / size2);
    for (let i = 0; i < count2; i++) {
      const from = i * size2;
      const to2 = Math.min(i * size2 + size2, order.length);
      if (!(each <= sum2)) continue;
      const from2 = i * size2;
      const to3 = Math.min(i * size2 + size2, order.length);
      const x: [Gc<u32[]>, Gc<i32[]>] = partsUsed(order, from2, to3, each);
      const used: Gc<u32[]> = x[0];
      const order2: Gc<i32[]> = x[1];
      const read = (i2: usize): u32 | null => {
        const x2: u32 | null = i2 < used.length ? used[i2] : used.length > 0 ? used[0] : null;
        if (x2 === null) return null;
        return tuBytesOf(tu, sources[0 + Math.trunc(x2 / count)], each, x2 % count);
      };
      const x2: u32 | null = read(0);
      const x3: u32 | null = read(1);
      const operands: [u32, u32] | null = x2 !== null && x3 !== null && used.length <= 2 ? [x2, x3] : null;
      const it: DynRegisters = registers(tu);
      const isOne = used.length === 1;
      let x4: u32 | null;
      if (operands !== null) {
        const a = operands[0];
        const b = operands[1];
        x4 = shuffleWide(it, a, b, isOne, order2);
      } else {
        x4 = null;
      }
      if (x4 !== null) parts.push(x4);
    }
    if (parts.length === 0 + Math.trunc(size / each)) return vectorOfParts(tu, to, parts, each);
    each = 0 + Math.trunc(each / 2);
  }
  const unit = Math.min(sum2, 16);
  const parts: Gc<u32[]> = [];
  const count = Math.trunc((order.length + 16 - 1) / 16);
  for (let i = 0; i < count; i++) {
    const from = i * 16;
    const to2 = Math.min(i * 16 + 16, order.length);
    const x: [Gc<u32[]>, Gc<i32[]>] = partsUsed(order, from, to2, unit);
    const used: Gc<u32[]> = x[0];
    const relative: Gc<i32[]> = x[1];
    const order2: Gc<i32[]> = filled<i32>(16, -1);
    const count2 = Math.min(16, relative.length);
    for (let i2 = 0; i2 < count2; i2++) {
      const item = relative[i2];
      if (!(item >= 0)) continue;
      order2[i2] = 0 + (0 + Math.trunc(item / (unit | 0))) * 16 + (0 + (item % (unit | 0)));
    }
    const count3 = 0 + Math.trunc(sum / unit);
    const all4: Gc<u32[]> = [];
    for (const item of used) {
      all4.push(tuBytesOf(tu, sources[0 + Math.trunc(item / count3)], unit, item % count3));
    }
    const all5: Gc<u32[]> = [];
    for (const item of all4) {
      all5.push(tuSameBits(tu, item, V128));
    }
    const part = shuffle16Bytes(registers(tu), all5, order2);
    parts.push(tuSameBits(tu, part, inRegister(Math.min(size, 16))));
  }
  return vectorOfParts(tu, to, parts, Math.min(size, 16));
}

/** And the order if these lie in a row. */
export function partsUsed(order: i32[], orderFrom: usize, orderTo: usize, size: u32): [Gc<u32[]>, Gc<i32[]>] {
  const used: Gc<u32[]> = [];
  const all: Gc<i32[]> = [];
  for (let i = orderFrom; i < orderTo; i++) {
    const f = (given: i32): i32 => {
      if (!(given >= 0)) return given;
      const known: usize | null = positionFrom(0, used.length, i2 => used[i2] === 0 + Math.trunc(given / size));
      const at = known ?? used.length;
      if (known === null) used.push(0 + Math.trunc(given / size));
      return ((at >>> 0) * size + (given % size)) | 0;
    };
    all.push(f(order[i]));
  }
  return [used, all];
}

export function shuffleElements(tu: Tu, sources: Kept[], indices: i64[], to: u32): Ex {
  const size = tu.types[tu.types[to >>> 2].base >>> 2].size;
  const first = tu.types[sources[0].ty >>> 2].len;
  let sum: i64 = 0n;
  for (const item of sources) {
    sum = maxI64(sum, tu.types[item.ty >>> 2].size);
  }
  const order: Gc<i32[]> = filled<i32>(usizeOf(wrapU64(tu.types[to >>> 2].size)), -1);
  for (let i = 0; i < indices.length; i++) {
    if (!(indices[i] >= 0n)) continue;
    const it = indices[i];
    const inSecond: i64 = it - first;
    const start: i64 = inSecond < 0n ? it * size : sum + inSecond * size;
    for (let item: i64 = 0n; item < size; item++) {
      order[i * usizeOf(wrapU64(size)) + usizeOf(wrapU64(item))] = int((start + item) & 0xffffffffn) | 0;
    }
  }
  return shuffle(tu, sources, order, to);
}

export function vectorArg(tu: Tu): Kept {
  const e = arg(tu);
  if (!isVector(tu, e.ty)) return err(tu, "vector required");
  return keepVector(tu, e);
}

/** `__builtin_shufflevector` */
export function shufflevector(tu: Tu): Ex {
  const a = vectorArg(tu);
  const b = vectorArg(tu);
  const indices: Gc<i64[]> = [];
  const t = tu.types[a.ty >>> 2].copy();
  if (tu.types[tu.types[b.ty >>> 2].base >>> 2].size !== tu.types[t.base >>> 2].size) return err(tu, "the elements differ in size");
  while (tokK(tu.tok) !== RP) {
    indices.push(constInt(tu));
    if (indices[indices.length - 1] >= t.len + tu.types[b.ty >>> 2].len) return err(tu, "there is no such element");
    endOfArg(tu);
  }
  const x = tu.ir.nodes[a.n];
  const y = tu.ir.nodes[b.n];
  if (isSimple(tu, a.n) && x.op === y.op && x.a === y.a && x.b === y.b && x.c === y.c) {
    for (let i = 0; i < indices.length; i++) {
      indices[i] %= t.len;
    }
  }
  let to: u32 = vectorLike(tu, t.base, i64(indices.length), a.ty);
  if ((t.fl & TF_SPREADS) !== 0) {
    to = cloneType(tu, to);
    tu.types[to >>> 2].fl |= TF_SPREADS;
  }
  return shuffleElements(tu, [a, b], indices, to);
}

/** `__builtin_shuffle` */
export function shuffleByVector(tu: Tu): Ex {
  const sources: Gc<Kept[]> = [vectorArg(tu), vectorArg(tu)];
  if (tokK(tu.tok) !== RP) sources.push(vectorArg(tu));
  const mask = remove(sources, sources.length - 1);
  const ty = (sources[0].ty & 0xfffffffc) >>> 0;
  const t = tu.types[sources[0].ty >>> 2].copy();
  const isAlike = (it: Kept): boolean => tu.types[it.ty >>> 2].size === t.size && tu.types[it.ty >>> 2].len === t.len;
  if (!isAlike(mask) || !sources.every(x => isAlike(x)) || !isInt(tu, tu.types[mask.ty >>> 2].base))
    return err(tu, "the vectors differ in size");
  const last: i64 = t.len * i64(sources.length) - 1n;
  const indices: Gc<u32[]> = [];
  const end = int(t.len & 0xffffffffn);
  for (let i = 0; i < end; i++) {
    const e = elementAt(tu, mask, i);
    indices.push(conv(tu, e, T_INT));
  }
  if (indices.every(x => isConst(tu, x))) {
    const all: Gc<i64[]> = [];
    for (const item of indices) {
      all.push(nodeImm(tu.ir.nodes[item]) & last);
    }
    return shuffleElements(tu, sources, all, ty);
  }
  if (sources.length === 1 && t.len === 16n && t.mt === V128) {
    const a = sources[0];
    const mask2 = partOf(tu, mask, V128, 0);
    const it: DynRegisters = registers(tu);
    const low = lanesRepeated(it, V128, SHUFFLE_BY_VECTOR_TABLE);
    const x = it.arch();
    let n: u32;
    if (x === Arch.X64) {
      const mask3 = bitwise(it, "and", mask2, low);
      n = vectorX64X64Sse(it, "pshufb", false, a.n, mask3);
    } else {
      const mask3 = neon(it, "and", 1, mask2, low);
      n = it.insn(V128, "=rr tbl %0.16b,{%1.16b},%2.16b", [a.n, mask3]);
    }
    return rvx(n, ty);
  }
  const row = arrayOf(tu, t.base, last + 1n);
  const row2 = addressOfTemp(tu, row);
  escapes(tu, row2);
  const count = sources.length;
  for (let i = 0; i < count; i++) {
    const i2: i64 = 0n + i64(i);
    const it = sources[i];
    const to = addOff(tu, row2, i2 * t.size);
    const from = addressOfVector(tu, it);
    const s = tuCopy(tu, to, from, t.size);
    tuEval(tu, s);
  }
  const first = rvx(row2, ptrTo(tu, t.base));
  const elements: Gc<Ex[]> = [];
  for (const index of indices) {
    const last2 = iconst(tu, I32, last);
    const index2 = rvx(bin(tu, AND, I32, index, last2), T_UINT);
    const address = ptrAdd(tu, first, index2, ADD).n;
    elements.push(rv(tu, memx(address, t.base)));
  }
  return vectorFrom(tu, ty, elements);
}
