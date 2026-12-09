// Made by tools/from-rust/cc.sh.
import { bitOf, ch, latin1 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, bytesOf, isAsciiLetter, isSame, isText, startsWith, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, chunkBy, concat } from "./own/buf.ts";
import { indexOfChar, memmem, memrmem, oneByte, stripPrefix, utf8Of } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { splice } from "../rust/lists.ts";
import { log32 } from "../rust/integers.ts";
import { AVX, AVX512VL } from "./constants.ts";
import { MOST_PARAMETERS } from "./constants-3.ts";
import { Arch } from "./records.ts";
import { MadeKind, Mask } from "./records-4.ts";
import type { Made } from "./records-4.ts";
import { Order, Row } from "./records-5.ts";
import { X64Shape } from "./records-8.ts";
import {
  BYTES_,
  BYTES_25_2E,
  BYTES_2E,
  BYTES_3D,
  BYTES_40,
  BYTES_40_20,
  BYTES_BF16,
  BYTES_BWDQ,
  BYTES_I,
  BYTES_K,
  BYTES_L,
} from "./literals.ts";
import { BYTES_R, BYTES_R_2, BYTES_SBF16, BYTES_V, BYTES__MM256_, BYTES__MM512_, BYTES__MM_, BYTES__ROUND } from "./literals-2.ts";
import { INTRINSIC_X64_TABLE, MAKE_TABLE, MAKE_TABLE_2, MAKE_TABLE_3, NAMES } from "./tables.ts";
import { descriptionOf, intrinsicIndexOf, renumbered, replaced, splitAtChar, typeOfFunction } from "./intrinsic.ts";
import {
  meaningOfToken,
  otherNameFor,
  placeOfToken,
  vector,
  x64Find,
  x64ShapeBytesOf,
  x64ShapeExpand,
  x64ShapeSizeOfLanes,
  x64ShapeSizeOfMask,
  x64ShapeTypeOf,
} from "./intrinsic-x64.ts";

export function x64Make(index: Ref<Gc<u32[]> | null>, full: Bytes, features: Wide, target: Arch): Made | null {
  if (!startsWithText(full, "_")) return null;
  if (index.value === null) index.value = intrinsicIndexOf(INTRINSIC_X64_TABLE);
  const index2 = index.value!;
  const builtin: Bytes | null = stripPrefix(full, "__builtin_ia32_");
  const dotted: Buf | null = builtin !== null ? concat(BYTES_2E, builtin) : null;
  const dotted2: Buf | null = dotted !== null && x64Find(index2, dotted.bytes(), (given: u8): boolean => true) !== null ? dotted : null;
  let other: Buf | null;
  if (builtin !== null && dotted2 === null) {
    const x: Buf | null = otherNameFor(builtin, index2);
    if (x === null) return null;
    other = x;
  } else {
    other = null;
  }
  const full2: Bytes = other !== null ? other.bytes() : full;
  const all: Bytes[] = [BYTES__MM_, BYTES__MM256_, BYTES__MM512_];
  const count = Math.min(MAKE_TABLE.length, 3);
  let found: [u32, Bytes] | null = null;
  for (let i = 0; i < count; i++) {
    const item = MAKE_TABLE[i];
    const item2: Bytes = all[i];
    if (startsWith(full2, item2)) {
      found = [item, item2];
      break;
    }
  }
  const x: [u32, Bytes] = found !== null ? found : [16, NOTHING];
  const width = x[0];
  const prefix: Bytes = x[1];
  const whole: Bytes = dotted2 !== null ? dotted2.bytes() : full2.subarray(prefix.length);
  let mask: Mask;
  let ahead: usize;
  if (startsWithText(whole, "mask_")) {
    mask = Mask.Merges;
    ahead = 5;
  } else if (startsWithText(whole, "maskz_")) {
    mask = Mask.Clears;
    ahead = 6;
  } else {
    mask = Mask.None;
    ahead = 0;
  }
  const round: usize | null = memrmem(whole, BYTES__ROUND);
  const round2: usize | null = round !== null && !startsWithText(whole.subarray(round + 6), "scale") ? round : null;
  const isPlain = mask === Mask.None && round2 === null;
  const holds = (mark: u8): boolean => {
    switch (mark) {
      case ch("-"): {
        return isPlain;
      }
      case ch("!"): {
        return features.and(AVX).isZero();
      }
      case ch("^"): {
        return isPlain && width !== 64 && features.and(AVX512VL).isZero();
      }
      case ch("W"): {
        return false;
      }
      default: {
        return width === (16 << (mark - ch("X"))) >>> 0;
      }
    }
  };
  const withoutRound = (at: usize, gap: Bytes): Buf => concat(whole.subarray(0, at), gap, whole.subarray(at + 6));
  const all2 = round2 !== null ? [round2] : [];
  const all3: Buf[] = [Buf.of(whole)];
  const all4: Gc<Buf[]> = [];
  for (const item of all3) {
    all4.push(item);
  }
  for (const part of all2) {
    const all5: Buf[] = [withoutRound(part, NOTHING), withoutRound(part, BYTES_)];
    for (const item of all5) {
      all4.push(item);
    }
  }
  const all5 = all4;
  let found2: [Buf, Row, Mask] | null = null;
  for (const item of all5) {
    const f = (it: Buf): [Buf, Row, Mask] | null => {
      const x2: Row | null = x64Find(index2, it.bytes(), holds);
      const asItIs: [Row, Mask] | null = x2 !== null ? [x2, Mask.None] : null;
      let x3: [Row, Mask] | null;
      if (asItIs !== null) {
        x3 = asItIs;
      } else {
        const f = (): [Row, Mask] | null => {
          const x4: Row | null = x64Find(index2, it.room.subarray(ahead, it.length), holds);
          if (x4 === null) return null;
          return [x4, mask];
        };
        x3 = f();
      }
      if (x3 === null) return null;
      const row = x3[0];
      const mask2 = x3[1];
      return [it, row, mask2];
    };
    const x2: [Buf, Row, Mask] | null = f(item);
    if (x2 !== null) {
      found2 = x2;
      break;
    }
  }
  if (found2 === null) return null;
  const spelling = found2[0];
  const row = found2[1];
  const mask2 = found2[2];
  const rounds = !isSame(spelling.bytes(), whole);
  const name = spelling.room.subarray(ahead, spelling.length);
  const name2 = name;
  const x2: [usize, usize] = placeOfToken(name2);
  const start = x2[0];
  const end = x2[1];
  const x3: [u8, u32, usize] = meaningOfToken(name2.subarray(start, end));
  const kind = x3[0];
  const size = x3[1];
  const used = x3[2];
  const token: Bytes = name2.subarray(start, start + used);
  const shape = new X64Shape(
    prefix,
    name2,
    token,
    token.length >= 3 &&
      token[0] === ch("p") &&
      (token[1] === ch("i") || token[1] === ch("u")) &&
      token[2] >= ch("1") &&
      token[2] <= ch("8")
      ? 8
      : width,
    kind,
    row.size ?? size,
    row.size === null &&
      ((token.length >= 3 && token[0] === ch("e") && token[1] === ch("p") && token[2] === ch("u")) ||
        (token.length >= 2 && token[0] === ch("p") && token[1] === ch("u")) ||
        (token.length >= 1 && token[0] === ch("u"))),
    0,
    "",
    !features.and(AVX).isZero(),
  );
  const signature: Bytes | null = stripPrefix(row.signature, "~");
  const converts = signature !== null;
  const all6 = chunkBy(signature ?? row.signature, (given: u8, next: u8): boolean => {
    switch (next) {
      case 120:
      case 121:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56: {
        return true;
      }
      default: {
        return false;
      }
    }
  });
  let x4: u32;
  if (converts) {
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (const item of all6) {
      const item2: u32 | null = x64ShapeSizeOfLanes(shape, item);
      if (item2 === null) continue;
      if (top === null || (item2 < top ? -1 : bitOf(item2 > top)) >= 0) {
        best = item2;
        top = item2;
      }
    }
    if (best === null) return null;
    x4 = 0 + Math.trunc(width / best);
  } else if (!converts && shape.width === 8) {
    x4 = 0 + Math.trunc(8 / shape.size);
  } else {
    x4 = 0 + Math.trunc((x64ShapeBytesOf(shape, all6[0], false) ?? width) / shape.size);
  }
  shape.lanes = x4;
  shape.result = x64ShapeTypeOf(shape, all6[0], converts);
  let holds2 = other !== null && kind === ch("i");
  if (holds2) {
    const x6 = all6[0];
    holds2 = (x6.length === 1 && x6[0] === ch("v")) || (x6.length === 1 && x6[0] === ch("m"));
  }
  if (holds2) {
    let lane: usize;
    if (prefix.length === 0 && name2.length >= 1) {
      const last = name2[name2.length - 1];
      lane = indexOfChar(BYTES_BWDQ, last) ?? 3;
    } else {
      lane = log32(shape.size);
    }
    const bytes = x64ShapeBytesOf(shape, all6[0], converts) ?? 8;
    shape.result = vector(MAKE_TABLE_2[lane], bytes);
  }
  const function_ = (types: Bytes[]): string => {
    const all7: Gc<string[]> = [];
    for (let i = 1; i < types.length; i++) {
      all7.push(x64ShapeTypeOf(shape, types[i], converts));
    }
    return typeOfFunction(shape.result, all7);
  };
  const letter: Bytes = oneByte("bwdq".charCodeAt(log32(shape.size)));
  const word2 = row.word;
  let word: Buf;
  if (word2 !== null) {
    word = replaced(word2, ch("#"), letter);
  } else {
    const name3: Bytes = stripPrefix(name2, "_m_") ?? name2;
    const all7 = new Buf();
    let skips = true;
    for (const item of name3) {
      if (skips && !isAsciiLetter(item)) continue;
      skips = false;
      all7.push(item);
    }
    word = all7;
  }
  const suffix = isText(token, "pbh") ? BYTES_BF16 : isText(token, "sbh") ? BYTES_SBF16 : token;
  const word3 = replaced(word.bytes(), ch("*"), suffix);
  const bytesOfResult: u32 | null = x64ShapeBytesOf(shape, all6[0], converts);
  const x5 = row.body;
  if (x5.length === 0 && !isPlain) return null;
  if (x5.length === 0 && isText(all6[1], "E")) {
    return { kind: MadeKind.List, first: function_(all6), second: Order.HighestFirst };
  }
  if (x5.length === 0) {
    return { kind: MadeKind.List, first: function_(all6), second: Order.LowestFirst };
  }
  if (x5.length >= 1 && (x5[0] === ch(">") || x5[0] === ch("{")) && rounds) return null;
  if (x5.length >= 1 && (x5[0] === ch(">") || x5[0] === ch("{")) && mask2 !== Mask.None) {
    const clears = mask2 === Mask.Clears;
    const result = all6[0];
    const all7: Bytes[] = [result, BYTES_K];
    const from = bitOf(clears);
    const all8: Gc<Bytes[]> = [];
    for (let i = from; i < 2; i++) {
      all8.push(all7[i]);
    }
    splice(all6, 1, 1, all8);
    const to = all6.length - 1;
    const at = 2 - bitOf(clears);
    const ahead2 = NAMES.subarray(0, at);
    const rest = NAMES.subarray(at, to);
    const ahead3 = ahead2;
    const rest2 = rest;
    const list = (names: Bytes): string => {
      const all9: Gc<string[]> = [];
      for (const item of names) {
        all9.push(utf8Of(item));
      }
      return all9.join(",");
    };
    if (bytesOfResult === null) return null;
    const body = `{return ${latin1(MAKE_TABLE_3[log32(bytesOfResult) - 4])}${latin1(whole.subarray(0, 6 - bitOf(!clears)))}mov_epi${shape.size * 8}(${list(ahead3)},$_$o(${list(rest2)}));}`;
    return { kind: MadeKind.Function, first: function_(all6), second: x64ShapeExpand(shape, bytesOf(body)) };
  }
  if (x5.length >= 1 && x5[0] === ch(">")) {
    const value: Bytes = x5.subarray(1);
    const value2 = x64ShapeExpand(shape, replaced(value, ch("@"), word3.bytes()).bytes());
    const keyword = isText(all6[0], "_") ? "" : "return ";
    return { kind: MadeKind.Function, first: function_(all6), second: `{${keyword}${value2};}` };
  }
  if (x5.length >= 1 && x5[0] === ch("{")) {
    const body = replaced(replaced(row.body, ch("@"), word3.bytes()).bytes(), ch("`"), BYTES_40);
    return { kind: MadeKind.Function, first: function_(all6), second: x64ShapeExpand(shape, body.bytes()) };
  }
  const x6 = descriptionOf(row.body);
  let letters: Buf = x6.letters;
  const flags = x6.flags;
  const text: Bytes = x6.text;
  let text2: Buf = Buf.of(text);
  if (width > 16 || mask2 !== Mask.None || rounds || word3.room[0] === ch("v") || kind === 104 || kind === 98) {
    const prefix2: Bytes = word3.room[0] === ch("v") ? NOTHING : BYTES_V;
    const each: Gc<Bytes[]> = chunkBy(text2.bytes(), (given: u8, given2: u8): boolean => given === ch("~") && given2 === ch("@"));
    const all7 = new Buf();
    for (const part of each) {
      const buffer = isText(part, "~@")
        ? concat(prefix2, BYTES_40)
        : part.length === 1 && part[0] === ch("~")
          ? Buf.ofText("v")
          : (part.length === 1 && part[0] === ch("[")) || (part.length === 1 && part[0] === ch("]"))
            ? new Buf()
            : Buf.of(part);
      for (const item of buffer.bytes()) {
        all7.push(item);
      }
    }
    text2 = all7;
    letters = replaced(letters.bytes(), ch("0"), BYTES_R);
  }
  let masking: string = "";
  if (mask2 !== Mask.None) {
    const keepsFirst = mask2 === Mask.Merges && (isText(all6[0], "_") || (1 < letters.length && letters.room[1] === ch("t")));
    const hasSource = mask2 === Mask.Merges && !keepsFirst && bytesOfResult !== null;
    if (hasSource && letters.room[0] === ch("&"))
      letters = replaced(replaced(letters.bytes(), ch("r"), BYTES_R_2).bytes(), ch("&"), BYTES_3D);
    const at = 1 + bitOf(keepsFirst);
    const added = bitOf(!hasSource);
    if (at > letters.length) return null;
    const all7: Bytes[] = [all6[0], BYTES_K];
    const all8: Gc<Bytes[]> = [];
    for (let i = added; i < 2; i++) {
      all8.push(all7[i]);
    }
    splice(all6, at, at, all8);
    const all9 = "tr";
    const all10 = new Buf();
    for (let i = added; i < 2; i++) {
      all10.push(all9.charCodeAt(i));
    }
    letters.splice(at, at, all10);
    text2 = renumbered(text2.bytes(), (it: u8): u8 => it + bitOf(it >= at) * (2 - (added & 255)));
    flags.retain((c: u8): boolean => {
      if (c === 118 || c === 108) return true;
      return false;
    });
    masking = `{%%k1}${mask2 === Mask.Clears ? "{z}" : ""}`;
    const load = `kmov^ %${at + 1 - added},%%k1;`;
    let rest: Bytes | null = text2.bytes();
    const all11: Gc<Buf[]> = [];
    for (;;) {
      const x7: Bytes | null = rest;
      let x8: [Bytes, Bytes | null] | null;
      if (x7 !== null) {
        const result: [Bytes, Bytes | null] = splitAtChar(x7, ch("|"));
        x8 = result;
      } else {
        x8 = null;
      }
      if (x8 === null) break;
      const one: Bytes = x8[0];
      const others: Bytes | null = x8[1];
      const isAtEnd = indexOfChar(one, ch("?")) === null;
      all11.push(concat(bytesOf(load), one, bytesOf("?".slice(0, bitOf(isAtEnd)))));
      rest = others;
    }
    const all12 = new Buf();
    let isFirst = true;
    for (const item of all11) {
      if (!isFirst) all12.push(ch("|"));
      isFirst = false;
      all12.add(item.bytes());
    }
    text2 = all12;
  }
  if (rounds) {
    const x7: usize | null = memmem(text2.bytes(), BYTES_40_20);
    if (x7 === null) return null;
    const at = x7 + 2;
    const text3 = `%r${all6.length}`;
    const all7 = new Buf();
    for (let i = 0; i < text3.length; i++) {
      all7.push(text3.charCodeAt(i));
    }
    text2.splice(at, at, all7);
    all6.push(BYTES_L);
    const buffer = replaced(letters.bytes(), ch("o"), BYTES_R);
    letters = concat(buffer.bytes(), BYTES_I);
  }
  if (all6.length !== letters.length || all6.length > MOST_PARAMETERS + 1) return null;
  const ofMask: Bytes = oneByte("wwdq".charCodeAt(log32(x64ShapeSizeOfMask(shape))));
  const ofResult: Bytes = oneByte("xtg".charCodeAt(log32(width) - 4));
  const all7: [u8, Bytes][] = [
    [ch("?"), bytesOf(masking)],
    [ch("^"), ofMask],
    [ch("#"), letter],
    [ch("@"), word3.bytes()],
  ];
  for (const item of all7) {
    const c = item[0];
    const with_ = item[1];
    text2 = replaced(text2.bytes(), c, with_);
  }
  for (;;) {
    const at: usize | null = memmem(text2.bytes(), BYTES_25_2E);
    if (at === null) break;
    text2.room[at + 1] = ofResult[0];
  }
  const flags2 = replaced(flags.bytes(), ch("#"), letter);
  const text3 = Buf.ofText(x64ShapeExpand(shape, text2.bytes()));
  return { kind: MadeKind.Instruction, first: function_(all6), second: [letters, flags2, text3], third: 0 };
}
