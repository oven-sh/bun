// Made by tools/from-rust/cc.sh.
import { bitOf, ch, latin1 } from "dough";
import { NOTHING, bytesOf, isAsciiLower, isAsciiUpper, isText, lower, startsWith } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { indexOfChar, stripSuffix } from "../rust/buf.ts";
import { divCeil, log32 } from "../rust/integers.ts";
import { Row } from "./records-5.ts";
import { X64Shape } from "./records-8.ts";
import { BYTES_, BYTES_128, BYTES_23, BYTES_2A, BYTES_2B, BYTES_BWDQ, BYTES_CWLQ, BYTES_I } from "./literals.ts";
import { BYTES_V, BYTES__MM, BYTES__M_ } from "./literals-2.ts";
import { INTRINSIC_X64_TABLE, MAKE_TABLE_2 } from "./tables.ts";
import { MEANING_OF_TOKEN_ALL } from "./tables-3.ts";
import { indexFind, nameWithWord, replaced, splitAtChar } from "./intrinsic.ts";
import { un } from "./expr.ts";

/** Where the part of the name lies that tells the type. */
export function placeOfToken(name: Bytes): [usize, usize] {
  let end: usize;
  if (
    name.length >= 5 &&
    name[name.length - 5] === ch("_") &&
    name[name.length - 4] === ch("m") &&
    name[name.length - 3] === ch("a") &&
    name[name.length - 2] === ch("s") &&
    name[name.length - 1] === ch("k")
  ) {
    const ahead: Bytes = name.subarray(0, name.length - 5);
    end = ahead.length;
  } else if (name.length >= 2 && name[0] === ch("_") && name[1] === ch("k")) {
    end = (stripSuffix(name, "_u8") ?? name).length;
  } else {
    end = name.length;
  }
  let count = 0;
  for (let i = end - 1; i >= 0; i--) {
    const item = name[i];
    if (item === ch("_")) break;
    count++;
  }
  return [end - count, end];
}

/** The kind of vector, the size of a lane, and how much of the token says so. */
export function meaningOfToken(token: Bytes): [u8, u32, usize] {
  let found: [Bytes, u8, u32] | null = null;
  for (const item of MEANING_OF_TOKEN_ALL) {
    if (startsWith(token, item[0])) {
      found = item;
      break;
    }
  }
  if (found !== null) return [found[1], found[2], found[0].length];
  if (
    token.length >= 5 &&
    (token[token.length - 4] === ch("3") || token[token.length - 4] === ch("6")) &&
    token[token.length - 2] === ch("x") &&
    (token[token.length - 1] === ch("2") || token[token.length - 1] === ch("4") || token[token.length - 1] === ch("8"))
  ) {
    const kind = token[token.length - 5];
    const digit = token[token.length - 3];
    let float: u8;
    let size: u32;
    if (digit === ch("2")) {
      float = ch("s");
      size = 4;
    } else {
      float = ch("d");
      size = 8;
    }
    return [kind === ch("f") ? float : ch("i"), size, token.length];
  }
  const x: Bytes = stripSuffix(token, "x") ?? token;
  if (x.length === 1 && x[0] === ch("h")) return [ch("h"), 2, 1];
  const size =
    x.length >= 2 && x[x.length - 2] >= ch("a") && x[x.length - 2] <= ch("z") && x[x.length - 1] === ch("8")
      ? 1
      : x.length >= 3 &&
          x[x.length - 3] >= ch("a") &&
          x[x.length - 3] <= ch("z") &&
          x[x.length - 2] === ch("1") &&
          x[x.length - 1] === ch("6")
        ? 2
        : x.length >= 3 &&
            x[x.length - 3] >= ch("a") &&
            x[x.length - 3] <= ch("z") &&
            x[x.length - 2] === ch("3") &&
            x[x.length - 1] === ch("2")
          ? 4
          : 8;
  return [ch("i"), size, token.length];
}

export function x64Find(index: u32[], name: Bytes, holds: (a: u8) => boolean): Row | null {
  const x: [usize, usize] = placeOfToken(name);
  const start = x[0];
  const end = x[1];
  const token: Bytes = name.subarray(start, end);
  let count = 0;
  for (const item of token) {
    if (!isAsciiLower(item)) break;
    count++;
  }
  const with_ = (kept2: usize, wildcard: Bytes): Row | null => {
    const name2 = concat(name.subarray(0, start + kept2), wildcard, name.subarray(end));
    return indexFind(index, INTRINSIC_X64_TABLE, name2.bytes(), holds);
  };
  const x2: Row | null = indexFind(index, INTRINSIC_X64_TABLE, name, holds);
  let x3: Row | null;
  if (x2 !== null) {
    x3 = x2;
  } else {
    let x4: Row | null;
    if (
      (token.length === 2 &&
        (token[0] === ch("p") || token[0] === ch("s")) &&
        (token[1] === ch("s") || token[1] === ch("d") || token[1] === ch("h"))) ||
      isText(token, "pbh") ||
      isText(token, "sbh")
    ) {
      const x5: Row | null = with_(1, BYTES_2A);
      x4 = x5 !== null ? x5 : with_(0, BYTES_2A);
    } else if (isText(token, "si128") || isText(token, "si256") || isText(token, "si512")) {
      x4 = with_(2, BYTES_2B);
    } else {
      const x5 = token.subarray(count);
      if ((x5.length === 1 && x5[0] === ch("8")) || isText(x5, "16") || isText(x5, "32") || isText(x5, "64") || isText(x5, "64x")) {
        x4 = with_(count, BYTES_23);
      } else {
        x4 = null;
      }
    }
    x3 = x4;
  }
  return x3;
}

export function vector(element: string, bytes: u32): string {
  return `${element} __attribute__((__vector_size__(${bytes}),__needs_avx__))`;
}

export function integer(size: u32, isUnsigned: boolean): string {
  const name = MAKE_TABLE_2[log32(size)];
  return `${isUnsigned ? "un" : ""}signed ${name}`;
}

/** The name and the size. */
export function x64ElementOf(kind: u8): [string, u32] {
  switch (kind) {
    case ch("s"): {
      return ["float", 4];
    }
    case ch("d"): {
      return ["double", 8];
    }
    case ch("h"): {
      return ["_Float16", 2];
    }
    case ch("b"): {
      return ["__bf16", 2];
    }
    default: {
      return ["long long", 8];
    }
  }
}

export function x64ShapeLane(x64Shape: X64Shape): string {
  if (x64Shape.kind === ch("i")) return integer(x64Shape.size, x64Shape.isUnsigned);
  const kind = x64Shape.kind;
  return x64ElementOf(kind)[0];
}

export function x64ShapeSizeOfMask(x64Shape: X64Shape): u32 {
  return divCeil(x64Shape.lanes, 8);
}

/** Of a letter for a vector and what follows it. */
export function x64ShapeSizeOfLanes(x64Shape: X64Shape, it: Bytes): u32 | null {
  if (it.length >= 1 && it[0] === ch("v")) return x64Shape.size;
  if (it.length === 2 && it[0] === ch("i") && it[1] >= ch("1") && it[1] <= ch("8")) {
    const digit = it[1];
    return digit - ch("0");
  }
  if (it.length >= 1 && (it[0] === ch("i") || it[0] === ch("s") || it[0] === ch("d") || it[0] === ch("h") || it[0] === ch("b"))) {
    const kind = it[0];
    return x64ElementOf(kind)[1];
  }
  return null;
}

export function x64ShapeBytesOf(x64Shape: X64Shape, it: Bytes, converts: boolean): u32 | null {
  const x: u32 | null = x64ShapeSizeOfLanes(x64Shape, it);
  if (x === null) return null;
  const x3 = it.subarray(1);
  return x3.length === 1 && x3[0] === ch("x")
    ? 16
    : x3.length === 1 && x3[0] === ch("y")
      ? 32
      : converts
        ? Math.max(x64Shape.lanes * x, 16)
        : Math.max(x64Shape.width, 16);
}

export function x64ShapeTypeOf(x64Shape: X64Shape, it: Bytes, converts: boolean): string {
  const bytes: u32 | null = x64ShapeBytesOf(x64Shape, it, converts);
  if (bytes !== null) {
    const kind = it[0] === ch("v") ? x64Shape.kind : it[0];
    return vector(x64ElementOf(kind)[0], bytes);
  }
  const letter = it[0];
  switch (letter) {
    case ch("m"): {
      return vector("long long", 8);
    }
    case ch("k"): {
      return integer(x64ShapeSizeOfMask(x64Shape), true);
    }
    case ch("e"): {
      return x64ShapeLane(x64Shape);
    }
    case ch("u"): {
      return integer(x64Shape.size, true);
    }
    case ch("E"):
    case ch("F"): {
      return vector(x64ShapeLane(x64Shape), x64Shape.width);
    }
    case ch("p"): {
      return "void*";
    }
    case ch("f"): {
      return "float";
    }
    case ch("g"): {
      return "double";
    }
    case ch("B"): {
      return "__bf16";
    }
    case ch("z"): {
      return "_Float16 _Complex";
    }
    case ch("_"): {
      return "void";
    }
    default: {
      const size: usize | null = indexOfChar(BYTES_CWLQ, lower(letter));
      return integer((1 << (size ?? 2)) >>> 0, isAsciiUpper(letter));
    }
  }
}

export function x64ShapeExpand(x64Shape: X64Shape, text: Bytes): string {
  let all: string = "";
  let rest: Bytes = text;
  for (;;) {
    const x: [Bytes, Bytes | null] = splitAtChar(rest, ch("$"));
    if (!(x[1] !== null)) break;
    const ahead: Bytes = x[0];
    const behind: Bytes = x[1];
    all += latin1(ahead);
    rest = 1 <= behind.length ? behind.subarray(1) : NOTHING;
    let x2: string;
    if (behind.length > 0 && behind[0] === ch("_")) {
      x2 = latin1(x64Shape.prefix);
    } else if (behind.length > 0 && behind[0] === ch("o")) {
      x2 = latin1(x64Shape.name);
    } else if (behind.length > 0 && behind[0] === ch("s")) {
      x2 = latin1(x64Shape.token);
    } else if (behind.length > 0 && behind[0] === ch("n")) {
      x2 = String(x64Shape.size * 8);
    } else if (behind.length > 0 && behind[0] === ch("N")) {
      x2 = String(x64Shape.lanes);
    } else if (behind.length > 0 && behind[0] === ch("v")) {
      x2 = x64Shape.hasVex ? "v" : "";
    } else if (behind.length > 0 && behind[0] === ch("T")) {
      x2 = x64Shape.result;
    } else if (behind.length > 0 && behind[0] === ch("e")) {
      x2 = x64ShapeLane(x64Shape);
    } else if (behind.length > 0 && behind[0] === ch("u")) {
      x2 = integer(x64Shape.size, true);
    } else if (behind.length > 0 && behind[0] === ch("V")) {
      x2 = vector(x64ElementOf(x64Shape.kind)[0], x64Shape.width);
    } else if (behind.length > 0 && behind[0] === ch("E")) {
      x2 = vector(x64ShapeLane(x64Shape), x64Shape.width);
    } else if (behind.length > 0 && behind[0] === ch("D")) {
      x2 = vector(integer(x64Shape.size, true), x64Shape.width);
    } else if (behind.length > 0 && behind[0] === ch("X")) {
      x2 = `${x64ShapeLane(x64Shape)} __attribute__((__ext_vector_type__(${0 + Math.trunc(x64Shape.width / x64Shape.size)}),__needs_avx__))`;
    } else {
      rest = behind;
      x2 = "$";
    }
    all += x2;
  }
  return all + latin1(rest);
}

/** What `__builtin_ia32_` and the name of an instruction come to. */
export function otherNameFor(builtin: Bytes, index: u32[]): Buf | null {
  const letters =
    builtin.length -
    3 *
      bitOf(
        builtin.length >= 1 &&
          (builtin[builtin.length - 1] === ch("8") || builtin[builtin.length - 1] === ch("6") || builtin[builtin.length - 1] === ch("2")),
      );
  if (!(letters <= builtin.length)) return null;
  const word = builtin.subarray(0, letters);
  const width = builtin.subarray(letters);
  const word2 = word;
  const width2 = width;
  const ofMmx = concat(BYTES__M_, word2);
  if (width2.length === 0 && indexFind(index, INTRINSIC_X64_TABLE, ofMmx.bytes(), (given: u8): boolean => true) !== null) return ofMmx;
  let word3: Bytes;
  let number: Bytes;
  if (word2.length === 6 && word2[0] === ch("p") && word2[1] === ch("s") && word2[5] === ch("i")) {
    word3 = word2.subarray(0, 5);
    number = BYTES_I;
  } else {
    word3 = word2;
    number = NOTHING;
  }
  if (!(word3.length >= 2)) return null;
  const at = word3.length - 2;
  if (!(at <= word3.length)) return null;
  const ahead = word3.subarray(0, at);
  const last = word3.subarray(at);
  const ahead2 = ahead;
  const last2 = last;
  const x: usize | null = indexOfChar(BYTES_BWDQ, last2[1]);
  const bits: string | null = x !== null ? String(8 << x) : null;
  const withSize: Buf | null = bits !== null ? concat(ahead2, last2.subarray(0, 1), BYTES_23) : null;
  const all: (Buf | null)[] = [Buf.of(word3), withSize, concat(ahead2, BYTES_2A)];
  let found: Bytes | null = null;
  for (const item of all) {
    if (item === null) continue;
    const x2: Bytes | null = nameWithWord(INTRINSIC_X64_TABLE, item.bytes());
    const x3: Bytes | null = x2 !== null ? x2 : nameWithWord(INTRINSIC_X64_TABLE, concat(BYTES_V, item.bytes()).bytes());
    if (x3 !== null) {
      found = x3;
      break;
    }
  }
  if (found === null) return null;
  const x2: [Bytes, Bytes | null] = splitAtChar(found, ch("_"));
  const stem: Bytes = x2[0];
  const rest: Bytes | null = x2[1];
  if (rest === null) return null;
  const rest2 = rest.length >= 1 && rest[rest.length - 1] === ch("*") ? Buf.of(last2) : replaced(rest, ch("#"), bytesOf(bits ?? ""));
  let ofPrefix: Bytes;
  let ofName: Bytes;
  if (width2.length === 0 || isText(width2, "128")) {
    ofPrefix = NOTHING;
    ofName = BYTES_128;
  } else {
    ofPrefix = width2;
    ofName = width2;
  }
  const rest3 = replaced(rest2.bytes(), ch("+"), ofName);
  return concat(BYTES__MM, ofPrefix, BYTES_, stem, number, BYTES_, rest3.bytes());
}
