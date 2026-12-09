// What the texts of instructions mean that the front end hands over.
import { i64 } from "dough";
import type { Bytes } from "../../rust/bytes.ts";
import {
  B_MEMORY,
  B_NUMBER,
  B_REGISTER,
  Bound,
  H_ANY,
  H_CONTINUES,
  H_NUMBER,
  H_OR_MEMORY,
  H_OR_REGISTER,
  H_UNLESS_VEX,
  Link,
  Manner,
} from "../all.ts";
import {
  MEANING,
  MEANS_EXTRACT,
  P_COMMUTES,
  P_IGNORES_ZERO,
  P_KEEPS_BITS,
  P_READS,
  P_STAYS,
  P_WRITES,
  encoderEncode,
  ThrownString,
  WORDS_OF_PATTERN,
} from "../all.ts";
import { Op, sizeOf, Ty } from "./ir.ts";
import { comparing, extracting, OVERLAPPING, Shape, SHIFT_OF_LANE, spreading } from "./lanes.ts";
import { Code } from "./machine.ts";

/** Beside the shape. */
export const enum Note {
  OnlyVex = 1 << 16,
  /** The operands are the other way round. */
  Swaps = 1 << 17,
  /** The last operand is the number that follows the instruction. */
  TakesNumber = 1 << 18,
  /** A bit of the result is to fill a lane. */
  Spreads = 1 << 19,
  NeedsDq = 1 << 20,
}

export class InLanes {
  constructor(
    readonly code: i32,
    readonly shape: i32,
    readonly imm: i32,
  ) {}
}

/** An instruction with VEX or EVEX, whose operands are registers. */
class Decoded {
  code = 0;
  reg = 0;
  third = 0;
  rm = 0;
  mask = 0;
  /** Where the next byte is, or zero if it is none of that kind. */
  end = 0;

  constructor(bytes: Bytes, at: int) {
    const size = at + 4 > bytes.length ? 0 : bytes[at] === 0xc5 ? 2 : bytes[at] === 0xc4 ? 3 : bytes[at] === 0x62 ? 4 : 0;
    if (size === 0 || at + size + 2 > bytes.length || bytes[at + size + 1] < 0xc0) return;
    const last = bytes[at + Math.min(size - 1, 2)];
    const map = size === 2 ? Code.X0f : ((bytes[at + 1] & 3) << 8) | ((last & 128) !== 0 ? Code.Wide : 0);
    this.code = Code.Sse | (size === 4 ? Code.Evex : 0) | map | ((last & 3) << 10) | bytes[at + size];
    this.reg = (bytes[at + size + 1] >> 3) & 7;
    this.rm = bytes[at + size + 1] & 7;
    this.third = (~last >> 3) & 15;
    this.mask = size === 4 ? bytes[at + 3] & 0x97 : 0;
    this.end = at + size + 2;
  }
}

/** By how a comparison is written: the logarithm of the size of its lanes. */
function laneOf(code: int): int {
  const [opcode, isWide] = [code & 0x3ff, (code & Code.Wide) !== 0 ? 1 : 0];
  if (opcode === 0x33e || opcode === 0x33f || opcode === 0x226 || opcode === 0x229) return isWide;
  return opcode === 0x31e || opcode === 0x31f || opcode === 0x227 || opcode === 0x239 ? 2 + isWide : -1;
}

/** There is one way to write a comparison. */
function comparison(it: Decoded, imm: int, note: int): InLanes | null {
  const lane = [0x574, 0x575, 0x576, 0x629, 0x564, 0x565, 0x566, 0x637].indexOf(it.code & 0xfff);
  const code = lane < 0 ? it.code : comparing(lane & 3);
  if (laneOf(code) < 0) return null;
  const shape = Shape.Compares | ((code & 0x300) === Code.X0f3a ? Shape.Imm8 : 0) | (laneOf(code) << SHIFT_OF_LANE);
  return new InLanes(code, shape | note, lane < 0 ? imm : lane < 4 ? 0 : 6);
}

/** It is assembled, to see whether it is one instruction of a usual kind, for vectors of those types. */
export function lanesOf(link: Link, pattern: u32, text: string, ty: Ty, from: Ty): InLanes | null {
  const words = link.patterns.words;
  const [effects, operands] = [(words[pattern + 2] & ~P_IGNORES_ZERO) >>> 0, words[pattern + 3] >>> 16];
  const isVex = text.startsWith(" v");
  const isPlain = (effects & 255) < 32 && ((effects & MEANING) === 0 || (effects & MEANING) === MEANS_EXTRACT);
  if ((effects & (P_READS | P_WRITES | P_STAYS)) !== 0 || !isPlain || (words[pattern + 3] & 0xffff) !== 1 || operands === 0) return null;
  if ((!isVex && !text.startsWith(" \xff\xfc\0")) || words[pattern + 4] !== 0) return null;
  if (text.endsWith("ptest \xff\x02\0,\xff\x01\0;sete \xff\0b;movzbl \xff\0b,\xff\0\0") && text.length < 48)
    return new InLanes(OVERLAPPING, Shape.Overlaps | (isVex ? Note.OnlyVex : 0), 0);
  const part = ["pextrb ", "", "pextrd ", "pextrq "].indexOf(text.slice(isVex ? 2 : 4, isVex ? 9 : 11));
  if (part >= 0 && (effects & MEANING) === MEANS_EXTRACT)
    return new InLanes(extracting(1 << part), Shape.Extracts | Shape.Imm8 | Note.TakesNumber, 0);
  const how = words.slice(pattern + WORDS_OF_PATTERN, pattern + WORDS_OF_PATTERN + 1 + operands);
  const hasNumber = (how[operands] & H_NUMBER) !== 0;
  const vectors = operands - (hasNumber ? 1 : 0);
  const isTied = (how[1] & (H_CONTINUES | H_UNLESS_VEX)) === H_CONTINUES;
  const yieldsBits = text.includes("movmsk") || text.includes(";kmov");
  if (vectors !== (isTied ? 3 : Math.min(vectors, 2)) || vectors === 0 || how.some(it => (it & 255) !== H_ANY)) return null;
  const assembled = (inMemory: int): Bytes => {
    const bound = how.map((_, k) => {
      if (k > vectors) return new Bound(B_NUMBER, Ty.I32, 0, 0, 0, 1n);
      if (k === inMemory) return new Bound(B_MEMORY, from, 0, 0, 0, i64(sizeOf(ty)));
      if (k === 0 && yieldsBits) return new Bound(B_REGISTER, text.includes("kmovq") ? Ty.I64 : Ty.I32, 1, 0, 0, 0n);
      return new Bound(B_REGISTER, k === 0 ? ty : from, isTied && k === 1 ? 17 : 17 + k, 0, 0, 0n);
    });
    return encoderEncode(link.encoder, link.patterns, pattern, bound, 0, bound.length, new Manner(true, 0, 0), link.target)[0].slice();
  };
  try {
    const bytes = assembled(-1);
    const it = new Decoded(bytes, 0);
    if (hasNumber && bytes[bytes.length - 1] !== 1) return null;
    if (
      vectors === 1 &&
      !yieldsBits &&
      it.end + (hasNumber ? 1 : 0) === bytes.length &&
      it.mask + it.third === 0 &&
      it.reg === 2 &&
      it.rm === 1
    )
      return new InLanes(it.code, Shape.Extracts | Note.OnlyVex | (hasNumber ? Shape.Imm8 | Note.TakesNumber : 0), 0);
    if (effects > 31 || it.end === 0 || it.mask !== 0 || it.reg !== (hasNumber && it.third === 1 ? it.reg : 1)) return null;
    const swaps = vectors === 2 && it.third === 3 && it.rm === 2;
    const isShift = hasNumber && vectors === 1 && it.third === 1 && it.rm === 2;
    if (!swaps && !isShift && (it.rm !== vectors + 1 || it.third !== (vectors === 1 ? 0 : vectors))) return null;
    const note = (isVex ? Note.OnlyVex : 0) | (swaps ? Note.Swaps : 0) | (hasNumber ? Note.TakesNumber : 0);
    if (text.includes("%k1")) {
      const at = it.end + ((it.code & 0x300) === Code.X0f3a ? 1 : 0);
      const next = new Decoded(bytes, at);
      const fills = (next.code & 0x3ff) === 0x325 && next.mask === 129 && next.third === 1 && bytes[next.end] === 255;
      if (hasNumber || swaps || next.end + (fills ? 1 : 0) !== bytes.length || next.reg !== 1 || next.rm !== 1) return null;
      const found = comparison(
        it,
        (it.code & 0x300) === Code.X0f3a ? bytes[at - 1] : 0,
        yieldsBits ? note : note | Note.Spreads | (fills ? Note.NeedsDq : 0),
      );
      const lane = found === null ? 0 : (found.shape >> SHIFT_OF_LANE) & 3;
      if (fills) return lane === ((next.code & Code.Wide) !== 0 ? 3 : 2) ? found : null;
      return (yieldsBits ? (next.code & 0x3ff) === 0x193 : next.code === spreading(lane)) ? found : null;
    }
    if (bytes.length !== it.end + (hasNumber ? 1 : 0)) return null;
    if (isShift) return new InLanes(it.code, Shape.Shift | note, it.reg << 8);
    const last = swaps ? 1 : vectors;
    let shape = ((effects & P_COMMUTES) !== 0 ? Shape.Commutes : 0) | (hasNumber ? Shape.Imm8 : 0) | (isTied ? Shape.Tied : 0);
    if ((how[last] & (H_OR_MEMORY | H_OR_REGISTER)) !== H_OR_MEMORY) shape |= Shape.InRegister;
    else if ((it.code & Code.Evex) !== 0 && !(assembled(last).length === bytes.length + 1 && assembled(last)[6] === 1))
      shape |= Shape.Partly;
    return new InLanes(it.code, shape | note, 0);
  } catch (e) {
    if (e instanceof ThrownString) return null;
    throw e;
  }
}

export function opOf(text: string, effects: u32, counts: u32, lastHow: u32): Op {
  if ((effects & P_KEEPS_BITS) !== 0) return Op.Bitcast;
  if ((effects & (P_READS | P_WRITES | P_STAYS)) !== 0) return Op.Insn;
  if (text === "" && counts === 0x10001 && lastHow === (H_ANY | H_CONTINUES)) return Op.Opaque;
  if (text.startsWith(" xorl ") && counts === 0x10001 && (lastHow & H_CONTINUES) === 0) return Op.IsKnown;
  if (text.startsWith("mov %rsp,") && counts === 1 && text.length === 12) return Op.StackPointer;
  if (text.trimStart().startsWith("mov \xff") && text.endsWith(",sp") && counts === 1 && text.length < 13) return Op.StackPointer;
  if (text.startsWith(" \xff\xfc\0cvttsd2si ") || text.startsWith(" \xff\xfc\0cvttss2si ")) return Op.F2I;
  return Op.Insn;
}
