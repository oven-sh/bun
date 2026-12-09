// Made by tools/from-rust/cc.sh.
import { bitOf, ch, latin1 } from "dough";
import { Ref, truncate } from "../rust/core.ts";
import { NOTHING, bytesOf, isText, kept, lower, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, chunkBy, concat } from "./own/buf.ts";
import { listed, memmem, oneByte, stripPrefix, stripPrefixBytes, stripSuffix, utf8Of } from "../rust/buf.ts";
import { insert } from "../rust/lists.ts";
import { log32 } from "../rust/integers.ts";
import { MOST_PARAMETERS } from "./constants-3.ts";
import { Arch, Arm64Shape } from "./records.ts";
import { IntrinsicArm64Operand, Last, MadeKind } from "./records-4.ts";
import type { Made } from "./records-4.ts";
import { Row } from "./records-5.ts";
import { BYTES_, BYTES_23, BYTES_24_H, BYTES_2E, BYTES_A } from "./literals.ts";
import { BYTES_Q, BYTES__, BYTES___BUILTIN__AARCH64_, BYTES___BUILTIN__ARM_ } from "./literals-2.ts";
import { INTRINSIC_ARM64_TABLE } from "./tables.ts";
import { descriptionOf, indexFind, intrinsicIndexOf, renumbered, replaced, splitAtChar, typeOfFunction } from "./intrinsic.ts";
import {
  arm64Find,
  arm64LetterFor,
  arm64ShapeExpand,
  arm64ShapeOperand,
  intrinsicArm64OperandInC,
  intrinsicArm64OperandInText,
  intrinsicArm64OperandIsInteger,
  intrinsicArm64OperandLanes,
  intrinsicArm64OperandNamed,
  intrinsicArm64OperandScalar,
} from "./intrinsic-arm64.ts";

export function arm64Make(index: Ref<Gc<u32[]> | null>, full: Bytes, hasHeader: boolean, target: Arch): Made | null {
  let found: Bytes | null = null;
  for (const item of [BYTES___BUILTIN__ARM_, BYTES___BUILTIN__AARCH64_, BYTES__] as const) {
    const x: Bytes | null = stripPrefixBytes(full, item);
    if (x !== null) {
      found = x;
      break;
    }
  }
  const dotted: Buf | null = found !== null ? concat(BYTES_2E, found) : null;
  const x: Bytes | null = stripPrefix(full, "v");
  const name: Bytes | null = x !== null && hasHeader ? x : null;
  const x2: Bytes | null = dotted !== null ? dotted.bytes() : name;
  if (x2 === null) return null;
  if (index.value === null) index.value = intrinsicIndexOf(INTRINSIC_ARM64_TABLE);
  const index2 = index.value!;
  const all = chunkBy(x2, (given: u8, given2: u8): boolean => given !== ch("_") && given2 !== ch("_"));
  const all2: Gc<Bytes[]> = [];
  for (const item of all) {
    if (isText(item, "_")) continue;
    all2.push(item);
  }
  const shape = new Arm64Shape(intrinsicArm64OperandScalar(ch("s"), 4), intrinsicArm64OperandScalar(ch("s"), 4), NOTHING, 8, 8, 0, false);
  let row: Row;
  let last: Last;
  let isHigh: boolean;
  let word: Buf;
  if (dotted !== null) {
    const x3: Row | null = indexFind(index2, INTRINSIC_ARM64_TABLE, x2, (given: u8): boolean => true);
    if (x3 === null) return null;
    row = x3;
    last = Last.AsItIs;
    isHigh = false;
    word = Buf.of(x2.subarray(1));
  } else {
    const rest = new Buf();
    let holds: boolean;
    if (all2.length > 0) {
      const x4 = all2[all2.length - 1];
      holds = x4.length === 2 && x4[0] === ch("x") && x4[1] >= ch("2") && x4[1] <= ch("4");
    } else {
      holds = false;
    }
    const several: Bytes | null = holds ? (() => all2.pop()!)() : null;
    if (!(all2.length > 0)) return null;
    shape.token = all2.pop()!;
    const x3: IntrinsicArm64Operand | null = intrinsicArm64OperandNamed(shape.token);
    if (x3 === null) return null;
    shape.last = x3;
    if (!(all2.length > 0)) return null;
    const first: IntrinsicArm64Operand | null = intrinsicArm64OperandNamed(all2[all2.length - 1]);
    truncate(all2, all2.length - bitOf(first !== null));
    if (!(all2.length > 0)) return null;
    const operation = all2[0];
    for (let i = 1; i < all2.length; i++) {
      const word2 = all2[i];
      if (isText(word2, "laneq")) shape.widthForLane = 16;
      const buffer = concat(BYTES_, stripSuffix(word2, "q") ?? word2);
      rest.add(buffer.bytes());
    }
    if (several !== null) {
      shape.count = several[1] - ch("0");
      rest.addText("_x#");
    }
    shape.first = first ?? shape.last;
    const first2 = shape.first;
    const last2 = shape.last;
    if (startsWithText(operation, "cvt")) {
      const letter = (it: IntrinsicArm64Operand): u8 => {
        if (intrinsicArm64OperandIsInteger(it)) return ch("i");
        return it.class_;
      };
      rest.pushAll(ch("_"), letter(first2), letter(last2));
    }
    if (!(operation.length > 0)) return null;
    const shorter = operation.subarray(0, operation.length - 1);
    const suffix = operation[operation.length - 1];
    const shorter2 = shorter;
    const all3: IntrinsicArm64Operand[] = [first2, last2];
    const isSize = all3.some(x4 => arm64LetterFor(x4.size) === suffix);
    const readings: [Bytes, u32, boolean] | null = suffix === ch("q") ? [shorter2, 16, false] : null;
    const readings2: [Bytes, u32, boolean] | null = isSize ? [shorter2, 8, true] : null;
    const all4: ([Bytes, u32, boolean] | null)[] = [[operation, 8, false], readings, readings2];
    let found2: [[Row, Last, boolean], [Bytes, u32, boolean]] | null = null;
    for (const item of all4) {
      if (item === null) continue;
      const f = (reading: [Bytes, u32, boolean]): [[Row, Last, boolean], [Bytes, u32, boolean]] | null => {
        const operation2 = reading[0];
        const width = reading[1];
        const isScalar = reading[2];
        const holds2 = (mark: u8): boolean => {
          switch (mark) {
            case ch("I"): {
              return intrinsicArm64OperandIsInteger(last2);
            }
            case ch("U"):
            case ch("P"):
            case ch("F"): {
              return last2.class_ === lower(mark);
            }
            case ch("W"): {
              return last2.size === 4;
            }
            case ch("X"): {
              return last2.size === 8;
            }
            case ch("O"): {
              return Math.max(first2.size, last2.size) === 16;
            }
            case ch("D"): {
              return width === 8;
            }
            case ch("Q"): {
              return width === 16;
            }
            case ch("A"): {
              return isScalar || last2.size === width;
            }
            case ch("!"): {
              return isScalar;
            }
            case ch("-"): {
              return first2.size < last2.size;
            }
            default: {
              return first2.size > last2.size;
            }
          }
        };
        const x4: [Row, Last, boolean] | null = arm64Find(index2, concat(operation2, rest.bytes()).bytes(), holds2);
        let x5: [Row, Last, boolean] | null;
        if (x4 !== null) {
          x5 = x4;
        } else {
          const f = (): [Row, Last, boolean] | null => {
            if (!(operation2.length >= 1 && operation2[operation2.length - 1] >= ch("2") && operation2[operation2.length - 1] <= ch("4")))
              return null;
            const stem: Bytes = operation2.subarray(0, operation2.length - 1);
            return arm64Find(index2, concat(stem, BYTES_23, rest.bytes()).bytes(), holds2);
          };
          x5 = f();
        }
        if (x5 === null) return null;
        return [x5, reading];
      };
      const x4: [[Row, Last, boolean], [Bytes, u32, boolean]] | null = f(item);
      if (x4 !== null) {
        found2 = x4;
        break;
      }
    }
    if (found2 === null) return null;
    const found3: [Row, Last, boolean] = found2[0];
    const reading: [Bytes, u32, boolean] = found2[1];
    const x4 = reading[0];
    if (x4.length >= 1 && x4[x4.length - 1] >= ch("2") && x4[x4.length - 1] <= ch("4") && several === null) {
      const digit = x4[x4.length - 1];
      shape.count = digit - ch("0");
    }
    shape.width = reading[1];
    shape.isScalar = reading[2];
    row = found3[0];
    last = found3[1];
    isHigh = found3[2];
    word = Buf.of(reading[0]);
  }
  const signed = intrinsicArm64OperandIsInteger(shape.first) ? shape.first : shape.last;
  const word2 = replaced(row.word ?? word.bytes(), ch("*"), oneByte(signed.class_));
  const all3 = chunkBy(row.signature, (given: u8, next: u8): boolean => {
    if (next === 35 || (next >= 50 && next <= 52)) return true;
    return false;
  });
  const all4: Gc<IntrinsicArm64Operand[]> = [];
  let found2: boolean = true;
  for (const item of all3) {
    const x3: IntrinsicArm64Operand | null =
      item.length === 1 && item[0] === ch("d") && isHigh ? arm64ShapeOperand(shape, BYTES_Q) : arm64ShapeOperand(shape, item);
    if (x3 !== null) all4.push(x3);
    if (x3 === null) {
      found2 = false;
      break;
    }
  }
  if (!found2) return null;
  const function_ = (types: IntrinsicArm64Operand[]): string => {
    const all5: Gc<string[]> = [];
    for (let i = 1; i < types.length; i++) {
      all5.push(intrinsicArm64OperandInC(types[i], target));
    }
    return typeOfFunction(intrinsicArm64OperandInC(types[0], target), all5);
  };
  const x3 = row.body;
  if (x3.length >= 1 && (x3[0] === ch(">") || x3[0] === ch("{"))) {
    if (last !== Last.AsItIs || isHigh) return null;
    const x4: string | null = arm64ShapeExpand(shape, replaced(row.body, ch("@"), word2.bytes()).bytes(), all4[0], target);
    if (x4 === null) return null;
    const keyword = all4[0].class_ === ch("_") ? "" : "return ";
    let body: string;
    if (x4.length >= 1 && x4.charCodeAt(0) === ch(">")) {
      const value: Bytes = bytesOf(x4.slice(1, x4.length));
      body = `{${keyword}${latin1(value)};}`;
    } else {
      body = x4;
    }
    return { kind: MadeKind.Function, first: function_(all4), second: body };
  }
  const x4 = descriptionOf(row.body);
  const letters = x4.letters;
  const flags = x4.flags;
  const text: Bytes = x4.text;
  let text2: Buf = replaced(text, ch(";"), BYTES_A);
  if (isHigh) {
    word2.push(ch("2"));
    const x6 = all3[0];
    if ((x6.length === 1 && x6[0] === ch("n")) || (x6.length === 1 && x6[0] === ch("m"))) {
      insert(all4, 1, all4[0]);
      all4[0] = all4[0].withBytes(16);
      letters.insert(1, ch("t"));
      text2 = renumbered(text2.bytes(), (it: u8): u8 => it + 1);
    }
  }
  for (;;) {
    const at: usize | null = memmem(text2.bytes(), BYTES_24_H);
    if (at === null) break;
    const all5 = "2";
    const to = bitOf(isHigh);
    const all6 = new Buf();
    for (let i = 0; i < to; i++) {
      all6.push(all5.charCodeAt(i));
    }
    text2.splice(at, at + 2, all6);
  }
  const at = all4.length - 1;
  const former = all4[all4.length - 1];
  let instead: string | null = null;
  let ahead: string = "";
  const size2 = row.size;
  const size = size2 !== null && size2 === 0 ? former.size * 2 : (size2 ?? former.size);
  if (size > 16) return null;
  const spread = intrinsicArm64OperandInText(new IntrinsicArm64Operand(former.class_, size, former.bytes, former.count), ch("S"), null);
  const picks = size >= 4 && row.size !== 0 && !isText(letters.bytes(), "=rrr");
  if (last === Last.Lane) {
    all4[at] = all4[at].withBytes(shape.widthForLane);
    all4.push(intrinsicArm64OperandScalar(ch("s"), 4));
    letters.push(ch("i"));
    const count = 0 + Math.trunc(size / former.size);
    const picked = count >= 2 && picks ? `${count}${utf8Of(arm64LetterFor(former.size))}` : utf8Of(arm64LetterFor(size));
    const picked2 = `%${at}.${picked}[%c${at + 1}]`;
    if (picks) {
      instead = picked2;
    } else {
      ahead = `dup ${spread},${picked2}\n`;
    }
  } else if (last === Last.Scalar) {
    all4[at] = all4[at].withBytes(0);
    if (intrinsicArm64OperandLanes(former) > 1 && picks && former.class_ === ch("f")) {
      instead = `%${at}.${utf8Of(arm64LetterFor(size))}[0]`;
    } else if (intrinsicArm64OperandLanes(former) > 1) {
      ahead = `dup ${spread},%w${at}\n`;
    }
  }
  if (all4.length !== letters.length || all4.length > MOST_PARAMETERS + 1) return null;
  const x5: string | null = arm64ShapeExpand(shape, replaced(text2.bytes(), ch("@"), word2.bytes()).bytes(), all4[0], target);
  if (x5 === null) return null;
  const all5 = ahead;
  let all6: string = all5;
  let rest: Bytes = bytesOf(x5);
  for (;;) {
    const x6: [Bytes, Bytes | null] = splitAtChar(rest, ch("%"));
    if (!(x6[1] !== null)) break;
    const plain: Bytes = x6[0];
    const behind: Bytes = x6[1];
    all6 += latin1(plain);
    rest = behind;
    let i: u8;
    let mark: u8 | null;
    if (
      behind.length >= 3 &&
      behind[0] >= ch("0") &&
      behind[0] <= ch("9") &&
      behind[1] === ch(".") &&
      behind[2] >= ch("A") &&
      behind[2] <= ch("Z")
    ) {
      const digit = behind[0];
      const mark2 = behind[2];
      i = digit;
      mark = mark2;
    } else {
      done2: {
        if (behind.length >= 2 && behind[0] >= ch("0") && behind[0] <= ch("9")) {
          const digit = behind[0];
          const next = behind[1];
          if (next !== ch(".")) {
            i = digit;
            mark = null;
            break done2;
          }
        }
        if (behind.length === 1 && behind[0] >= ch("0") && behind[0] <= ch("9")) {
          const digit = behind[0];
          i = digit;
          mark = null;
        } else {
          all6 += utf8Of(ch("%"));
          continue;
        }
      }
    }
    rest = behind.subarray(1 + 2 * bitOf(mark !== null));
    const number = i - ch("0");
    if (!(number < letters.length)) return null;
    const x8 = letters.room[number];
    const instead2 = instead;
    all6 +=
      x8 === ch("i")
        ? `#%${number}`
        : x8 === ch("m") || x8 === ch("M")
          ? `%${number}`
          : instead2 !== null && number === at
            ? instead2
            : number === at && !(ahead === "")
              ? intrinsicArm64OperandInText(former, ch("S"), mark)
              : intrinsicArm64OperandInText(all4[number], i, mark);
  }
  all6 += latin1(rest);
  const isMoved = (i: usize): boolean => {
    const names: [Bytes, Bytes, Bytes] = [
      listed([ch("%"), "ewx".charCodeAt(0), ch("0") + (i & 255)]),
      listed([ch("%"), "ewx".charCodeAt(1), ch("0") + (i & 255)]),
      listed([ch("%"), "ewx".charCodeAt(2), ch("0") + (i & 255)]),
    ];
    let holds = all4[i].bytes === 0;
    if (holds) {
      const x7 = letters.room[i];
      holds = x7 === 61 || x7 === 114 || x7 === 82 || x7 === 116;
    }
    let holds2 = holds;
    if (holds2) {
      const all7: Bytes[] = [kept(names[0]), kept(names[1]), kept(names[2])];
      holds2 = !all7.some(x6 => memmem(bytesOf(all6), x6) !== null);
    }
    return holds2;
  };
  const end = all4.length;
  let sum: u8 = 0;
  for (let item = 0; item < end; item++) {
    sum = sum | ((bitOf(isMoved(item)) << item) & 255);
  }
  const flags2 = replaced(flags.bytes(), ch("#"), oneByte("bwdqx".charCodeAt(log32(shape.last.size))));
  return { kind: MadeKind.Instruction, first: function_(all4), second: [letters, flags2, Buf.ofText(all6)], third: sum };
}
