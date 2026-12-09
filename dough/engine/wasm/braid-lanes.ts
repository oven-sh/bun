"use dough";
// What does the work of an instruction on vectors of which the last operand is a constant.
import { isArm64 } from "dough";
import { Op } from "./ops.ts";

/** A case, and its units from the second on. */
export class Instead implements Value {
  constructor(
    readonly op: int,
    readonly a: u16,
    readonly b: u16,
    readonly c: u16,
  ) {}
}

export const AS_IT_IS = new Instead(Op.Unreachable, 0, 0, 0);

/** The numbers of the lanes of so many bytes. There are none if bytes do not stay together. */
function inGroups(lanes: int[], size: int): int[] {
  const stay = lanes.every((lane, k) => lane === lanes[k - (k % size)] + (k % size) && lane % size === k % size);
  return stay ? lanes.filter((_, k) => k % size === 0).map<int>(lane => lane >> (31 - Math.clz32(size))) : [];
}

function twoBitsEach(lanes: int[]): u16 {
  return lanes.reduce<int>((all, lane, k) => all | ((lane & 3) << (2 * k)), 0) & 255;
}

function zipped(lanes: int[], a: u16, b: u16): Instead {
  for (let size = 0; size < 4; size++) {
    const groups = inGroups(lanes, 1 << size), count = groups.length;
    for (const first of [0, count >> 1]) {
      const op = (first === 0 ? Op.ZipLow8 : Op.ZipHigh8) + size;
      if (count > 0 && groups.every((it, k) => it === first + (k >> 1) + (k & 1) * count)) return new Instead(op, a, b, 0);
      if (count > 0 && groups.every((it, k) => it === first + (k >> 1) + (~k & 1) * count)) return new Instead(op, b, a, 0);
    }
  }
  return AS_IT_IS;
}

export function shuffled(lanes: int[], a: u16, b: u16, mask: u16): Instead {
  const words = isArm64() ? [] : inGroups(lanes, 4);
  if (a === b || lanes.every(lane => lane >> 4 === lanes[0] >> 4)) {
    const from = lanes[0] < 16 ? a : b;
    return words.length > 0 ? new Instead(Op.Pick, from, twoBitsEach(words), 0) : new Instead(Op.Shuffle, from, mask, 0);
  }
  const [first, second] = lanes[0] < 16 ? [a, b] : [b, a];
  if (lanes.every((lane, k) => lane === ((lanes[0] + k) & 31))) return new Instead(Op.Slide, first, second, lanes[0] & 15);
  const isMixed = words.length > 0 && words[0] >> 2 === words[1] >> 2 && words[2] >> 2 === words[3] >> 2;
  return isMixed ? new Instead(Op.Mix32, first, second, twoBitsEach(words)) : zipped(lanes, a, b);
}

export function shifted(op: int, a: u16, by: int): Instead {
  const [size, how] = [(op - 0x60) >> 5, (op & 31) - 0x0b];
  if (size < 1 || size > 3 || how < 0 || how > 2 || (size === 3 && how === 1)) return AS_IT_IS;
  if (isArm64() && how > 0 && (by & ((8 << size) - 1)) === 0) return AS_IT_IS;
  return new Instead(size === 3 ? Op.Shl64By + (how >> 1) : Op.Shl16By + (size - 1) * 3 + how, a, by & ((8 << size) - 1), 0);
}

/** `constant`, `user`: their places. */
export function insteadOf(code: Fixed<u16>, constant: u32, user: u32): Instead {
  const [to, a, b, op] = [code[constant + 1], code[user + 2], code[user + 3], code[user + 5]];
  if (op === 0x0d && code[user + 4] === to) {
    const lanes: int[] = [];
    for (let k = 0; k < 16; k++) lanes.push((code[constant + 2 + (k >> 1)] >> ((k & 1) * 8)) & 31);
    return shuffled(lanes, a, b, to);
  }
  return b === to ? shifted(op, a, code[constant + 2]) : AS_IT_IS;
}
