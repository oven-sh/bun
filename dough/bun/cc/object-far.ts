// Made by tools/from-rust/cc.sh.
import { bitOf, ch, i64, u64, wrapI64 } from "dough";
import { isText, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { bytesOf32, listed, oneByte } from "../rust/buf.ts";
import { partitionPoint } from "../rust/lists.ts";
import { CODE } from "./constants.ts";
import { LONGEST } from "./constants-2.ts";
import { MAKE_DETOUR_FOR_OPERAND_RDI, MAKE_DETOUR_FOR_OPERAND_RSI, MAKE_DETOUR_FOR_OPERAND_RSP, RBX } from "./constants-3.ts";
import { Depends, FarInstruction } from "./records-2.ts";
import { Link } from "./records-4.ts";
import { Relocation } from "./records-5.ts";
import {
  MAKE_DETOUR_FOR_OPERAND_TABLE,
  MAKE_DETOUR_FOR_OPERAND_TABLE_2,
  MAKE_DETOUR_FOR_OPERAND_TABLE_3,
  MAKE_DETOUR_FOR_OPERAND_TABLE_4,
  MAKE_DETOUR_FOR_OPERAND_TABLE_5,
} from "./tables.ts";
import { wordWithAddress } from "./object-relocation.ts";
import { linkNoteDistance, linkWrite, readArray30 } from "./link.ts";
import { bump } from "./link-2.ts";

export function hasOperands(map: u8, opcode: u8): boolean {
  if (map === 0 && opcode <= 63) return (opcode & 4) === 0;
  if (
    map === 0 &&
    (opcode === 99 ||
      opcode === 105 ||
      opcode === 107 ||
      (opcode >= 128 && opcode <= 143) ||
      opcode === 192 ||
      opcode === 193 ||
      opcode === 198 ||
      opcode === 199 ||
      (opcode >= 208 && opcode <= 211))
  )
    return true;
  if (map === 0 && ((opcode >= 216 && opcode <= 223) || opcode === 246 || opcode === 247 || opcode === 254 || opcode === 255)) return true;
  if (map === 0) return false;
  if (
    map === 1 &&
    ((opcode >= 5 && opcode <= 11) || opcode === 14 || (opcode >= 48 && opcode <= 55) || opcode === 119 || (opcode >= 128 && opcode <= 143))
  )
    return false;
  if (map === 1 && ((opcode >= 160 && opcode <= 162) || (opcode >= 168 && opcode <= 170) || (opcode >= 200 && opcode <= 207))) return false;
  return true;
}

export function decode(code: Bytes): FarInstruction | null {
  let at: usize = 0;
  let word: usize = 4;
  let address: usize = 8;
  for (let i = 0; i < LONGEST; i++) {
    const item = code[i];
    let x: boolean;
    switch (item) {
      case 38:
      case 46:
      case 54:
      case 62:
      case 100:
      case 101:
      case 102:
      case 103:
      case 240:
      case 242:
      case 243: {
        x = true;
        break;
      }
      default: {
        x = false;
      }
    }
    if (!x) break;
    at++;
    if (item === 102) {
      word = 2;
    } else if (item === 103) {
      address = 4;
    }
  }
  let extension: [usize, u8] | null = null;
  let isWide: boolean = false;
  if ((code[at] & 240) === 64) {
    extension = [at, 1];
    isWide = (code[at] & 8) !== 0;
    word = isWide ? 4 : word;
    at++;
  }
  let isInverted: boolean = false;
  let thirdRegister: u8 = 255;
  let map: u8;
  let skipped: usize;
  const x = code.subarray(at, at + 2);
  if (isText(x, "\u000f8")) {
    map = 2;
    skipped = 2;
  } else if (isText(x, "\u000f:")) {
    map = 3;
    skipped = 2;
  } else if (x.length === 2 && x[0] === 15) {
    map = 1;
    skipped = 1;
  } else if (x.length === 2 && x[0] === 197) {
    const rest = x[1];
    thirdRegister = ((~rest & 255) >> 3) & 7;
    map = 1;
    skipped = 2;
  } else {
    done5: {
      if (x.length === 2 && (x[0] === 196 || x[0] === ch("b") || x[0] === 143)) {
        const first = x[0];
        const rest = x[1];
        if (first !== 143 || (rest & 8) !== 0) {
          extension = [at + 1, 32];
          isInverted = true;
          thirdRegister = ((~code[at + 2] & 255) >> 3) & 7;
          if (first === 98) {
            map = rest & 7;
            skipped = 4;
          } else {
            map = rest & 31;
            skipped = 3;
          }
          break done5;
        }
      }
      if (x.length === 2 && x[0] === 213) return null;
      map = 0;
      skipped = 0;
    }
  }
  if (map === 4 || map === 7) return null;
  const opcode = code[at + skipped];
  const operandsAt = at + skipped + 1;
  let len: usize = operandsAt;
  const operands = code[operandsAt];
  if (hasOperands(map, opcode)) {
    const hasIndex = operands < 192 && (operands & 7) === 4;
    const base = code[operandsAt + bitOf(hasIndex)] & 7;
    len += 1 + bitOf(hasIndex);
    const x3 = operands >> 6;
    let x2: usize;
    matched: {
      switch (x3) {
        case 0: {
          if (base === 5) {
            x2 = 4;
            break matched;
          }
          break;
        }
        case 1: {
          x2 = 1;
          break matched;
        }
        case 2: {
          x2 = 4;
          break matched;
        }
      }
      x2 = 0;
    }
    len += x2;
  }
  const tests = (operands & 48) === 0;
  len +=
    map === 0 && opcode <= 63
      ? [0, 0, 0, 0, 1, word, 0, 0][opcode & 7]
      : map === 0 && (opcode === 104 || opcode === 105 || opcode === 129 || opcode === 169 || opcode === 199)
        ? word
        : map === 0 &&
            (opcode === 106 ||
              opcode === 107 ||
              (opcode >= 112 && opcode <= 128) ||
              opcode === 131 ||
              opcode === 168 ||
              (opcode >= 176 && opcode <= 183) ||
              opcode === 192 ||
              opcode === 193 ||
              opcode === 198)
          ? 1
          : map === 0 && (opcode === 205 || (opcode >= 224 && opcode <= 231) || opcode === 235)
            ? 1
            : map === 0 && opcode >= 160 && opcode <= 163
              ? address
              : map === 0 && opcode >= 184 && opcode <= 191 && isWide
                ? 8
                : map === 0 && opcode >= 184 && opcode <= 191
                  ? word
                  : map === 0 && (opcode === 194 || opcode === 202)
                    ? 2
                    : map === 0 && opcode === 200
                      ? 3
                      : (map === 0 && (opcode === 232 || opcode === 233)) || (map === 1 && opcode >= 128 && opcode <= 143) || map === 10
                        ? 4
                        : map === 0 && opcode === 246
                          ? bitOf(tests)
                          : map === 0 && opcode === 247 && tests
                            ? word
                            : (map === 1 &&
                                  (opcode === 15 ||
                                    (opcode >= 112 && opcode <= 115) ||
                                    opcode === 164 ||
                                    opcode === 172 ||
                                    opcode === 186 ||
                                    opcode === 194 ||
                                    (opcode >= 196 && opcode <= 198))) ||
                                map === 3 ||
                                map === 8
                              ? 1
                              : 0;
  return len <= LONGEST ? new FarInstruction(len, extension, isInverted, map === 0 ? opcode : null, operandsAt, thirdRegister) : null;
}

export function instructionAround(link: Link, at: u32): [u32, Bytes, FarInstruction] | null {
  const starts = link.objects.startsOfCode;
  const to = partitionPoint(starts, 0, starts.length, (given: u32): boolean => given <= at);
  if (!(to > 0)) return null;
  let start: u32 = starts[to - 1];
  for (;;) {
    const code: Bytes = readArray30(link, start);
    const x: FarInstruction | null = decode(code);
    if (x === null) return null;
    if (start + (x.len >>> 0) > at) {
      const isDisplacement = start + (x.operandsAt >>> 0) + 1 === at && x.operandsAt + 5 <= x.len && (code[x.operandsAt] & 199) === 5;
      return isDisplacement ? [start, kept(code), x] : null;
    }
    start = start + (x.len >>> 0);
  }
}

/** The instruction moves to a place where there is room to load the address first. */
export function makeDetourForOperand(link: Link, far: Relocation): boolean {
  const x: [u32, Bytes, FarInstruction] | null = instructionAround(link, far.at);
  if (x === null) return false;
  const start = x[0];
  const code: Bytes = kept(x[1]);
  const it = x[2];
  const end = start + (it.len >>> 0);
  const word = wordWithAddress(link, far.symbol, wrapI64(far.addend + i64(end - far.at)));
  if (it.plainOpcode === 141) {
    linkWrite(link, far.at - 2, MAKE_DETOUR_FOR_OPERAND_TABLE);
    linkWrite(link, far.at, bytesOf32((word - end) >>> 0));
    linkNoteDistance(link, far.at, Depends.Distance32, word);
    return true;
  }
  const register = (code[it.operandsAt] >> 3) & 7;
  const first = new Buf();
  let jump: u8 = 233;
  let load: Bytes;
  let rest: Buf;
  const x2 = it.plainOpcode;
  if (x2 !== null && x2 === 255 && (register === 2 || register === 4)) {
    jump = register === 2 ? 232 : 233;
    load = MAKE_DETOUR_FOR_OPERAND_TABLE_3;
    rest = Buf.of(MAKE_DETOUR_FOR_OPERAND_TABLE_2);
  } else if (x2 !== null && x2 === 255 && register === 6) {
    first.pushAll(86, 86);
    const rest2: Bytes = MAKE_DETOUR_FOR_OPERAND_TABLE_4;
    load = MAKE_DETOUR_FOR_OPERAND_TABLE_5;
    rest = Buf.of(rest2);
  } else {
    if ((x2 !== null && x2 === 143) || (x2 !== null && x2 === 255 && (register === 3 || register === 5))) return false;
    if (x2 !== null && (x2 <= 63 || (x2 >= 132 && x2 <= 139)) && register === MAKE_DETOUR_FOR_OPERAND_RSP && (code[0] & 252) === 72)
      return false;
    const all: u8[] = [MAKE_DETOUR_FOR_OPERAND_RSI, MAKE_DETOUR_FOR_OPERAND_RDI, RBX];
    let found: u8 | null = null;
    for (const item of all) {
      if (item !== register && item !== it.thirdRegister) {
        found = item;
        break;
      }
    }
    const free = found ?? RBX;
    const x3 = it.extension;
    if (x3 !== null) {
      const byte = x3[0];
      const bit = x3[1];
      code[byte] = (code[byte] & (~bit & 255)) | (it.isInverted ? bit : 0);
    }
    first.pushAll(72, 141, 100, 36, 128, 80 | free);
    const to = it.operandsAt;
    const all2 = oneByte((register << 3) | free);
    const from = it.operandsAt + 5;
    const to2 = it.len;
    const all3 = listed([88 | free, 72, 141, 164, 36, 128, 0, 0, 0]);
    const x4 = 5 | ((free << 3) & 255);
    const all4 = new Buf();
    const all5: Bytes[] = [code.subarray(0, to), all2, code.subarray(from, to2), all3];
    for (const item of all5) {
      all4.add(item);
    }
    load = listed([72, 139, x4]);
    rest = all4;
  }
  const loaded = (first.length >>> 0) + 7;
  const size = loaded + (rest.length >>> 0) + 5;
  const detour = bump(link, CODE, u64(size), 16n);
  first.add(load);
  first.add32((word - (detour + loaded)) >>> 0);
  first.add(rest.bytes());
  first.push(233);
  first.add32((end - (detour + size)) >>> 0);
  linkWrite(link, detour, first.bytes());
  linkNoteDistance(link, detour + loaded - 4, Depends.Distance32, word);
  const replacement = Buf.filled(it.len, 144);
  replacement.room[0] = jump;
  replacement.room.set(bytesOf32((detour - (start + 5)) >>> 0), 1);
  linkWrite(link, start, replacement.bytes());
  return true;
}
