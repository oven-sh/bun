// Made by tools/from-rust/cc.sh.
import { bitOf, ch } from "dough";
import { filled } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { utf8Of, zeros } from "../rust/buf.ts";
import { Cursor, allFrom, at2, positionFrom } from "../rust/lists.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { AVX512BW } from "./constants.ts";
import { V128, V256, V512 } from "./constants-4.ts";
import { DynRegisters } from "./abstract.ts";
import { Arch } from "./records.ts";
import { IN_TWO_STEPS_TABLE, LIBC_CALL_TABLE, SHUFFLE_ON_ARM64_TABLE } from "./tables.ts";
import { lanes, neon1 } from "./vector-arm64.ts";
import { bitwise, computesIntegers, sse1, vectorX64X64Sse } from "./vector-x64.ts";
import { lanesRepeated } from "./vector-lanes.ts";
import { sizeOf } from "./vector.ts";

export function agrees(order: i32[], orderFrom: usize, orderTo: usize, with_: (a: i32) => i32): boolean {
  const count = orderTo - orderFrom;
  return allFrom(0, count, i => {
    const it = order[orderFrom + i];
    return it < 0 || it === with_(i);
  });
}

/** If it leaves units of so many bytes as they are. */
export function inUnits(order: i32[], size: i32): Gc<i32[]> | null {
  const unit = (it: i32[]): i32 | null => {
    const count = it.length;
    let found: [i32, i32] | null = null;
    for (let item = 0; item < count; item++) {
      if (it[item] >= 0) {
        found = [item, it[item]];
        break;
      }
    }
    if (found === null) return -1;
    const i = found[0];
    const known = found[1];
    const start = known - i;
    return 0 + (start % size) === 0 && agrees(it, 0, it.length, (i2: i32): i32 => start + i2) ? 0 + Math.trunc(start / size) : null;
  };
  const size2 = usizeOfInt(size);
  const count = Math.trunc((order.length + size2 - 1) / size2);
  const all: Gc<i32[]> = [];
  let found: boolean = true;
  for (let i = 0; i < count; i++) {
    const x: i32 | null = unit(order.slice(i * size2, Math.min(i * size2 + size2, order.length)));
    if (x !== null) all.push(x);
    if (x === null) {
      found = false;
      break;
    }
  }
  return found ? all : null;
}

/** Two bits for each of four. */
export function asNumber(units: i32[], unitsFrom: usize, unitsTo: usize): i32 {
  const count = unitsTo - unitsFrom;
  let sum: i32 = 0;
  for (let item = 0; item < count; item++) {
    const it = units[unitsFrom + item];
    sum = sum | ((it < 0 ? item : it & 3) << (0 + item * 2));
  }
  return sum;
}

/** The bytes of the second operand come first. */
export function turned(order: i32[], size: i32): Gc<i32[]> {
  const all: Gc<i32[]> = [];
  for (const item of order) {
    all.push(item < 0 ? item : item ^ size);
  }
  return all;
}

/** What one instruction does to each 16 bytes of two operands. */
export function instructionOfX64(order: i32[]): string | null {
  const all: [i32, string][] = [
    [1, "bw"],
    [2, "wd"],
    [4, "dq"],
    [8, "qdq"],
  ];
  for (const item of all) {
    const size = item[0];
    const name = item[1];
    const all2: [i32, u32][] = [
      [0, ch("l")],
      [8, ch("h")],
    ];
    for (const item2 of all2) {
      const start = item2[0];
      const half = item2[1];
      if (
        agrees(
          order,
          0,
          order.length,
          (i: i32): i32 =>
            start + (0 + (0 + Math.trunc(i / (0 + size * 2))) * size) + (0 + (i % size)) + ((0 + Math.trunc(i / size)) & 1) * 16,
        )
      ) {
        return `punpck${utf8Of(half)}${name}`;
      }
    }
  }
  const words: Gc<i32[]> | null = inUnits(order, 2);
  let x: Gc<i32[]> | null;
  if (words !== null) {
    const count = words.length;
    x = allFrom(0, count, i => {
      const it = words[i];
      return it < 0 || (it & 7) === i;
    })
      ? words
      : null;
  } else {
    x = null;
  }
  if (x !== null) {
    const words2: Gc<i32[]> = x;
    const count = words2.length;
    let sum: i32 = 0;
    for (let item = 0; item < count; item++) {
      sum = sum | (bitOf(words2[item] >= 8) << item);
    }
    return `pblendw $${sum},`;
  }
  const units: Gc<i32[]> | null = inUnits(order, 4);
  if (
    units !== null &&
    allFrom(0, 2, i => units[i] < 4) &&
    allFrom(2, units.length, i => {
      const x2 = units[i];
      return !(x2 >= 0 && x2 < 4);
    })
  ) {
    return `shufps $${asNumber(units, 0, units.length)},`;
  }
  let found: i32 | null = null;
  for (let item = 1; item < 16; item++) {
    if (agrees(order, 0, order.length, (i: i32): i32 => (i + item) ^ 16)) {
      found = item;
      break;
    }
  }
  if (found === null) return null;
  return `palignr $${found},`;
}

/** The same for one operand. */
export function instructionOfX64ForOne(order: i32[]): string | null {
  const units: Gc<i32[]> | null = inUnits(order, 4);
  if (units !== null) {
    return `pshufd $${asNumber(units, 0, units.length)},`;
  }
  const x: Gc<i32[]> | null = inUnits(order, 2);
  if (x === null) return null;
  if (agrees(x, 4, x.length, (i: i32): i32 => i + 4) && allFrom(0, 4, i => x[i] < 4)) {
    return `pshuflw $${asNumber(x, 0, 4)},`;
  }
  if (
    agrees(x, 0, 4, (i: i32): i32 => i) &&
    allFrom(4, x.length, i => {
      const x2 = x[i];
      return !(x2 >= 0 && x2 < 4);
    })
  ) {
    return `pshufhw $${asNumber(x, 4, x.length)},`;
  }
  return null;
}

/** What one instruction brings together from two operands, and the order into which that has to be put. */
export function inTwoSteps(order: i32[], arch: Arch): [Gc<i32[]>, Gc<i32[]>] | null {
  const byTurns = (size: i32, start: i32): Gc<i32[]> => {
    const all: Gc<i32[]> = [];
    for (let i = 0; i < 16; i++) {
      all.push(start + (0 + (0 + Math.trunc(i / (0 + size * 2))) * size) + (0 + (i % size)) + ((0 + Math.trunc(i / size)) & 1) * 16);
    }
    return all;
  };
  const candidates: Gc<Gc<i32[]>[]> = [];
  for (const size of IN_TWO_STEPS_TABLE) {
    const all = byTurns(size, 0);
    const all2 = byTurns(size, 8);
    candidates.push(all, all2);
  }
  if (arch === Arch.X64) {
    const all: Gc<i32[]> = [];
    for (let i = 0; i < 16; i++) {
      all.push(i + bitOf(order.some(x => 0 + Math.trunc(x / 2) === 0 + Math.trunc(i / 2) + 8)) * 16);
    }
    candidates.push(all);
    const x: Gc<i32[]> | null = inUnits(order, 4);
    const units: Gc<i32[]> = x !== null ? x : [];
    const pairs: [Gc<i32[]>, Gc<i32[]>] = [[], []];
    for (const it of units) {
      if (!(it >= 0)) continue;
      if (!at2(pairs, 0 + Math.trunc(usizeOfInt(it) / 4)).includes(it)) at2(pairs, 0 + Math.trunc(usizeOfInt(it) / 4)).push(it);
    }
    const all2 = pairs[0];
    const all3 = pairs[1];
    if (all2.length >= 1 && all3.length >= 1) {
      const a = all2[0];
      const b = all3[0];
      const four = pairs[0][pairs[0].length - 1];
      const four2 = pairs[1][pairs[1].length - 1];
      const all4: Gc<i32[]> = [];
      for (let i = 0; i < 16; i++) {
        all4.push(0 + [a, four, b, four2][0 + Math.trunc(usizeOfInt(i) / 4)] * 4 + (0 + (i % 4)));
      }
      candidates.push(all4);
    }
  }
  let found: [Gc<i32[]>, Gc<i32[]>] | null = null;
  for (const item of candidates) {
    const f = (first: Gc<i32[]>): [Gc<i32[]>, Gc<i32[]>] | null => {
      const place = (given: i32): i32 | null => {
        if (given < 0) return given;
        const x: usize | null = positionFrom(0, first.length, i => first[i] === given);
        if (x === null) return null;
        return x | 0;
      };
      const all: Gc<i32[]> = [];
      let found2: boolean = true;
      for (const item2 of order) {
        const x: i32 | null = place(item2);
        if (x !== null) all.push(x);
        if (x === null) {
          found2 = false;
          break;
        }
      }
      if (!found2) return null;
      return [first, all];
    };
    const x: [Gc<i32[]>, Gc<i32[]>] | null = f(item);
    if (x !== null) {
      found = x;
      break;
    }
  }
  return found;
}

export function shuffle16Bytes(self: DynRegisters, operands: u32[], order: i32[]): u32 {
  if (operands.length === 0) return lanesRepeated(self, V128, LIBC_CALL_TABLE);
  if (operands.length === 1) {
    const a = operands[0];
    if (agrees(order, 0, order.length, (i: i32): i32 => i)) return a;
  }
  let one: u32 | null;
  if (operands.length === 1) {
    const a = operands[0];
    one = shuffleAtOnce(self, a, null, order);
  } else if (operands.length === 2) {
    const a = operands[0];
    const b = operands[1];
    const x: u32 | null = shuffleAtOnce(self, a, b, order);
    one = x !== null ? x : shuffleAtOnce(self, b, a, turned(order, 16));
  } else {
    one = null;
  }
  if (one !== null) {
    const n = one;
    return n;
  }
  if (operands.length === 2) {
    const x: [Gc<i32[]>, Gc<i32[]>] | null = inTwoSteps(order, self.arch());
    if (x !== null) {
      const first: Gc<i32[]> = x[0];
      const then: Gc<i32[]> = x[1];
      const both2 = shuffle16Bytes(self, operands, first);
      return shuffle16Bytes(self, [both2], then);
    }
  }
  let all: u32 = 0;
  const count = operands.length;
  for (let i = 0; i < count; i++) {
    const it = operands[i];
    const all2 = new Buf();
    for (const item of order) {
      all2.push(item >> 4 === i ? item & 255 & 15 : 128);
    }
    const indices = self.valueOfBytes(V128, all2.bytes());
    const x2 = self.arch();
    let x: u32;
    if (x2 === Arch.X64 && i === 0) {
      x = vectorX64X64Sse(self, "pshufb", false, it, indices);
    } else if (x2 === Arch.X64) {
      const n = vectorX64X64Sse(self, "pshufb", false, it, indices);
      x = bitwise(self, "or", all, n);
    } else if (i === 0) {
      x = self.insn(V128, "=rr tbl %0.16b,{%1.16b},%2.16b", [it, indices]);
    } else {
      x = self.insn(V128, "=tRR tbx %0.16b,{%2.16b},%3.16b", [all, it, indices]);
    }
    all = x;
  }
  return all;
}

export function shuffleAtOnce(self: DynRegisters, a: u32, b: u32 | null, order: i32[]): u32 | null {
  if (self.arch() === Arch.Arm64) return shuffleOnArm64(self, a, b, order);
  if (b === null) {
    const x: string | null = instructionOfX64ForOne(order);
    if (x === null) return null;
    return sse1(self, x, self.typeOf(a), a);
  }
  const name: string | null = instructionOfX64(order);
  if (name !== null) return vectorX64X64Sse(self, name, false, a, b);
  const x: Gc<i32[]> | null = inUnits(order, 4);
  if (x === null) return null;
  const count = x.length;
  const all: Gc<[i32, i32][]> = [];
  for (let item = 0; item < count; item++) {
    const item2 = x[item];
    if (!(item2 >= 0 && item2 !== item)) continue;
    all.push([item, item2]);
  }
  if (!(all.length === 1 && all[0][1] >= 4)) return null;
  const to = all[0][0];
  const from = all[0][1];
  const text = `=0r ~insertps $${((from & 3) << 6) | (to << 4)},%2,[%1,]%0`;
  return self.insn(V128, text, [a, b]);
}

export function shuffleOnArm64(self: DynRegisters, a: u32, b: u32 | null, order: i32[]): u32 | null {
  let mask: i32;
  let second: u32;
  if (b !== null) {
    mask = 31;
    second = ch("2");
  } else {
    mask = 15;
    second = ch("1");
  }
  const operands = b ?? a;
  const x: [string, Gc<u32[]>] = b !== null ? ["=rr", [a, operands]] : ["=r", [a]];
  const letters = x[0];
  const operands2: Gc<u32[]> = x[1];
  for (const size of IN_TWO_STEPS_TABLE) {
    const t = lanes(V128, size >>> 0);
    const lane = (i: i32): i32 => 0 + Math.trunc(i / size);
    const letter = t.slice(t.length - 1);
    const is = (unit: (a: i32) => i32): boolean =>
      agrees(order, 0, order.length, (i: i32): i32 => (0 + unit(lane(i)) * size + (0 + (i % size))) & mask);
    const count = 0 + Math.trunc(16 / size);
    for (let half = 0; half < 2; half++) {
      let name: string;
      if (is((i: i32): i32 => 0 + Math.trunc((0 + half * count) / 2) + (0 + Math.trunc(i / 2)) + (0 + (i & 1) * count))) {
        name = "zip";
      } else if (is((i: i32): i32 => 0 + i * 2 + half)) {
        name = "uzp";
      } else if (is((i: i32): i32 => (i & -2) + half + (0 + (i & 1) * count))) {
        name = "trn";
      } else {
        continue;
      }
      const text = `${letters} ${name}${half + 1} %0.${t},%1.${t},%${utf8Of(second)}.${t}`;
      return self.insn(V128, text, operands2);
    }
    const units: Gc<i32[]> | null = inUnits(order, size);
    if (units === null) continue;
    let found: i32 | null = null;
    for (const item of units) {
      if (item >= 0) {
        found = item;
        break;
      }
    }
    if (found === null) return null;
    if (agrees(units, 0, units.length, (given: i32): i32 => found)) {
      const text = `=r dup %0.${t},%1.${letter}[${found}]`;
      return self.insn(V128, text, [a]);
    }
    for (const within of SHUFFLE_ON_ARM64_TABLE) {
      if (within > size && agrees(units, 0, units.length, (i: i32): i32 => i ^ (0 + Math.trunc(within / size) - 1))) {
        return neon1(self, `rev${0 + within * 8}`, size >>> 0, a);
      }
    }
    const count2 = units.length;
    const all: Gc<[i32, i32][]> = [];
    for (let item = 0; item < count2; item++) {
      const it = units[item];
      if (!(it >= 0 && it !== item)) continue;
      all.push([item, units[item]]);
    }
    const moved = new Cursor<[i32, i32]>(all);
    const x2: [i32, i32] | null = moved.next();
    const x3: [i32, i32] | null = moved.next();
    if (x2 !== null && x3 === null) {
      const to = x2[0];
      const from = x2[1];
      const letters2 = b !== null ? "=tR" : "=t";
      if (b === null || from >= count) {
        const from2 = 0 + (from % count);
        const text = `${letters2} mov %0.${letter}[${to}],%${utf8Of(second)}.${letter}[${from2}]`;
        return self.insn(V128, text, operands2);
      }
    }
  }
  let found: i32 | null = null;
  for (let item = 1; item < 16; item++) {
    if (agrees(order, 0, order.length, (i: i32): i32 => (i + item) & mask)) {
      found = item;
      break;
    }
  }
  if (found === null) return null;
  const text = `${letters} ext %0.16b,%1.16b,%${utf8Of(second)}.16b,#${found}`;
  return self.insn(V128, text, operands2);
}

/** With registers of more than 128 bits. */
export function shuffleWide(self: DynRegisters, a: u32, b: u32, isOne: boolean, order: i32[]): u32 | null {
  const ty = self.typeOf(a);
  const size = sizeOf(ty) | 0;
  if (agrees(order, 0, order.length, (i: i32): i32 => i)) return a;
  const count = order.length;
  const stays = allFrom(0, count, i => {
    const it = order[i];
    return it < 0 || 0 + Math.trunc((0 + (it % size)) / 16) === 0 + Math.trunc(i / 16);
  });
  const common: Gc<i32[]> = filled<i32>(16, -1);
  for (let i = 0; i < order.length; i++) {
    if (!(order[i] >= 0)) continue;
    const it = order[i];
    common[i % 16] = 0 + (0 + (0 + Math.trunc(it / size)) * 16 + (0 + (it % 16)));
  }
  const isCommon = (i: i32): i32 => 0 + (0 + Math.trunc(common[i & 15] / 16)) * size + (0 + (common[i & 15] % 16)) + (i & -16);
  if (stays && agrees(order, 0, order.length, isCommon)) {
    const isThere = (it: DynRegisters, name: string): boolean => {
      if (name.length >= 1 && name.charCodeAt(0) === ch("s")) return true;
      if (name.length >= 2 && name.charCodeAt(0) === ch("p") && name.charCodeAt(1) === ch("b"))
        return ty === V256 && computesIntegers(it, 1, ty);
      if (
        (name.length >= 6 &&
          name.charCodeAt(0) === ch("p") &&
          name.charCodeAt(1) === ch("s") &&
          name.charCodeAt(2) === ch("h") &&
          name.charCodeAt(3) === ch("u") &&
          name.charCodeAt(4) === ch("f") &&
          name.charCodeAt(5) === ch("d")) ||
        (name.length >= 2 && name.charCodeAt(name.length - 2) === ch("d") && name.charCodeAt(name.length - 1) === ch("q"))
      )
        return computesIntegers(it, 4, ty);
      return computesIntegers(it, 1, ty);
    };
    if (isOne) {
      const x: string | null = instructionOfX64ForOne(common);
      if (x !== null && isThere(self, x)) {
        return sse1(self, x, ty, a);
      }
    } else {
      const x: string | null = instructionOfX64(common);
      if (x !== null && isThere(self, x)) return vectorX64X64Sse(self, x, false, a, b);
      const x2: string | null = instructionOfX64(turned(common, 16));
      if (x2 !== null && isThere(self, x2)) return vectorX64X64Sse(self, x2, false, b, a);
    }
  }
  if (ty === V256) {
    const halves: Gc<i32[]> | null = inUnits(order, 16);
    if (halves !== null) {
      const number = Math.max(halves[0], 0) | (Math.max(halves[1], 0) << 4);
      return vectorX64X64Sse(self, `perm2f128 $${number},`, false, a, b);
    }
  }
  const indices = (it: DynRegisters, unit: usize): u32 | null => {
    const x: Gc<i32[]> | null = inUnits(order, unit | 0);
    if (x === null) return null;
    const bytes: Bytes = zeros(64);
    for (let i = 0; i < x.length; i++) {
      const index = x[i];
      bytes[i * unit] = Math.max(index, 0) & 255;
    }
    return it.valueOfBytes(ty, bytes);
  };
  if (ty === V512) {
    const hasWords = !self.featuresWith(ty).and(AVX512BW).isZero();
    let indices2: u32;
    let text: string;
    const indices3: u32 | null = indices(self, 4);
    if (indices3 !== null) {
      indices2 = indices3;
      text = "=tro vpermt2d %3,%2,%0";
    } else {
      const x: u32 | null = indices(self, 2);
      if (x !== null && hasWords) {
        indices2 = x;
        text = "=tro vpermt2w %3,%2,%0";
      } else {
        const x2: u32 | null = shuffleWithinLanes(self, a, b, order);
        return x2 !== null && stays && hasWords ? x2 : null;
      }
    }
    return self.insn(ty, text, [a, indices2, b]);
  }
  if (!computesIntegers(self, 4, ty)) return null;
  const x: Gc<i32[]> | null = inUnits(order, 8);
  if (x !== null && isOne) {
    return sse1(self, `permq $${asNumber(x, 0, x.length)},`, ty, a);
  }
  const indices2: u32 | null = indices(self, 4);
  if (indices2 !== null) {
    const indices3 = self.rereadable(indices2);
    const first = vectorX64X64Sse(self, "permd", false, indices3, a);
    if (isOne) return first;
    const x2: Gc<i32[]> | null = inUnits(order, 4);
    if (x2 === null) return null;
    const count2 = x2.length;
    let sum: i32 = 0;
    for (let item = 0; item < count2; item++) {
      sum = sum | (bitOf(x2[item] >= 8) << item);
    }
    const second = vectorX64X64Sse(self, "permd", false, indices3, b);
    return vectorX64X64Sse(self, `pblendd $${sum},`, false, first, second);
  }
  const x2: u32 | null = shuffleWithinLanes(self, a, b, order);
  return x2 !== null && stays ? x2 : null;
}

export function shuffleWithinLanes(self: DynRegisters, a: u32, b: u32, order: i32[]): u32 | null {
  const ty = self.typeOf(a);
  const all: u32[] = [a, b];
  const all2: i32[] = [0, sizeOf(ty) | 0];
  const all3: Gc<u32[]> = [];
  for (let i = 0; i < 2; i++) {
    const n = all[i];
    const start = all2[i];
    const isOwn = (it: i32): boolean => it >= start && it < start + (sizeOf(ty) | 0);
    const all4 = new Buf();
    for (const item of order) {
      all4.push(isOwn(item) ? item & 255 & 15 : 128);
    }
    const indices = self.valueOfBytes(ty, all4.bytes());
    const item: u32 | null = order.some(x => isOwn(x)) ? vectorX64X64Sse(self, "pshufb", false, n, indices) : null;
    if (item === null) continue;
    all3.push(item);
  }
  const picked = new Cursor<u32>(all3);
  const x: u32 | null = picked.next();
  if (x === null) return null;
  const second: u32 | null = picked.next();
  return second !== null ? bitwise(self, "or", x, second) : x;
}
