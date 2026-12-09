"use on demand";
"use among threads";
import { Buf, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiHexDigit, storeWtf8 } from "../../../rust/bytes.ts";
import { fromU32, toDigit } from "../../../rust/integers.ts";
import { lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, latin1, letters } from "dough";
import { contains, indexOfAny, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { Kind } from "./ast.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";

/** `foldLines` */
function foldLines(source: Bytes): Cow<Bytes, Pinned<Buf>> {
  const firstNewline = indexOfCharUsize(source, 10);
  if (firstNewline === null) return { kind: CowKind.Borrowed, value: source };
  const line = cut(source, 0, firstNewline);
  const x = lastPositionFrom(0, line.length, i => {
    const b = line[i];
    return !(b === 32 || b === 9);
  });
  const result = pinned(Buf.of(cut(source, 0, x !== null ? x + 1 : 0)));
  let sep = Separator.Space;
  let rest = cut(source, firstNewline + 1);
  for (;;) {
    const newline = indexOfCharUsize(rest, 10);
    if (newline === null) break;
    const line = cut(rest, 0, newline);
    const line2 = cut(
      line,
      positionFrom(0, line.length, i => {
        const b = line[i];
        return !(b === 32 || b === 9);
      }) ?? line.length,
    );
    const x = lastPositionFrom(0, line2.length, i => {
      const b = line2[i];
      return !(b === 32 || b === 9);
    });
    const line3 = cut(line2, 0, x !== null ? x + 1 : 0);
    if (line3.length === 0) {
      if (sep === Separator.LineBreak) result.push(10);
      else sep = Separator.LineBreak;
    } else {
      result.push(sep);
      result.add(line3);
      sep = Separator.Space;
    }
    rest = cut(rest, newline + 1);
  }
  result.push(sep);
  const line2 = rest;
  result.add(
    cut(
      rest,
      positionFrom(0, line2.length, i => {
        const b = line2[i];
        return !(b === 32 || b === 9);
      }) ?? line2.length,
    ),
  );
  return { kind: CowKind.Owned, value: result };
}

const enum Separator {
  Space = 32,
  LineBreak = 10,
}

/** `scalar.source`, for a scalar of `kind` whose source text is `source`. */
export function scalarSource(kind: Kind, source: Bytes): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  if (kind === Kind.QuoteSingle) return singleQuotedValue(source);
  if (kind === Kind.QuoteDouble) return doubleQuotedValue(source);
  return foldLines(source);
}

function singleQuotedValue(source: Bytes): Cow<Bytes, Pinned<Buf>> {
  const to = Math.max(source.length - 1, 0);
  const folded = foldLines(1 <= to && to <= source.length ? cut(source, 1, to) : NOTHING);
  if (!contains(cowDeref_U8s(folded), letters("''"))) return folded;
  const result = pinned(new Buf(cowDeref_U8s(folded).length));
  let i: usize = 0;
  for (;;) {
    const all = cowDeref_U8s(folded);
    const at = i;
    if (at >= all.length) break;
    const byte = all[at];
    result.push(byte);
    let ch2 = byte === ch("'");
    if (ch2) {
      const all = cowDeref_U8s(folded);
      const at = i + 1;
      ch2 = at < all.length && all[at] === ch("'");
    }
    i += ch2 ? 2 : 1;
  }
  return { kind: CowKind.Owned, value: result };
}

function doubleQuotedValue(source: Bytes): Cow<Bytes, Pinned<Buf>> {
  const end = Math.max(source.length - 1, 0);
  const inner: Bytes = 1 <= end && end <= source.length ? cut(source, 1, end) : NOTHING;
  if (indexOfAny(inner, letters("\\\n")) === null) return { kind: CowKind.Borrowed, value: inner };
  const result = pinned(new Buf(inner.length));
  let i: usize = 1;
  while (i < end) {
    const ch_ = source[i];
    if (ch_ === 10) {
      // `foldNewline`
      let fold: usize = 0;
      for (;;) {
        const at = i + 1;
        if (!(at < source.length && (source[at] === 32 || source[at] === 9 || source[at] === 10))) break;
        const at2 = i + 1;
        if (at2 < source.length && source[at2] === 10) fold++;
        i++;
      }
      if (fold === 0) result.push(ch(" "));
      else result.resize(result.length + fold, 10);
    } else if (ch_ === ch("\\")) {
      i++;
      const next = source[i];
      let escape: string | null;
      switch (next) {
        case ch("0"):
          escape = "\u0000";
          break;
        case ch("a"):
          escape = "\u0007";
          break;
        case ch("b"):
          escape = "\b";
          break;
        case ch("e"):
          escape = "\u001b";
          break;
        case ch("f"):
          escape = "\f";
          break;
        case ch("n"):
          escape = "\n";
          break;
        case ch("r"):
          escape = "\r";
          break;
        case ch("t"):
          escape = "\t";
          break;
        case ch("v"):
          escape = "\u000b";
          break;
        case ch("N"):
          escape = "\xc2\x85";
          break;
        case ch("_"):
          escape = "\xc2\xa0";
          break;
        case ch("L"):
          escape = "\xe2\x80\xa8";
          break;
        case ch("P"):
          escape = "\xe2\x80\xa9";
          break;
        case ch(" "):
          escape = " ";
          break;
        case ch('"'):
          escape = '"';
          break;
        case ch("/"):
          escape = "/";
          break;
        case ch("\\"):
          escape = "\\";
          break;
        case 9:
          escape = "\t";
          break;
        default:
          escape = null;
      }
      if (escape !== null) {
        result.addText(escape);
      } else if (next === 10) {
        // An escaped line break produces nothing, and the next line's indentation is skipped too.
        for (;;) {
          const at = i + 1;
          const ch2 = at < source.length ? source[at] : null;
          if (!(ch2 !== null && (ch2 === 32 || ch2 === 9))) break;
          i++;
        }
      } else if (next === 120 || next === 117 || next === 85) {
        const length = next === ch("x") ? 2 : next === ch("u") ? 4 : 8;
        // `parseCharCode`
        const from = i + 1;
        const to = i + 1 + length;
        const digits =
          from <= to && to <= source.length ? (cut(source, from, to).every(x => isAsciiHexDigit(x)) ? cut(source, from, to) : null) : null;
        let x: u32 | null;
        if (digits !== null) {
          let sum: u32 = 0;
          for (const digit of digits) sum = ((Math.imul(sum, 16) >>> 0) + (toDigit(digit, 16) ?? 0)) >>> 0;
          x = sum;
        } else {
          x = null;
        }
        const code = x !== null && x <= 0x10ffff ? x : null;
        if (code !== null) {
          const character = fromU32(code) ?? 65533;
          const room = zeros(4);
          const length = storeWtf8(room, character);
          result.addText(latin1(room.subarray(0, length)));
        } else {
          result.add(cut(source, i - 1, Math.min(i + 1 + length, source.length)));
        }
        i += length;
      } else {
        result.add(cut(source, i - 1, i + 1));
      }
    } else if (ch_ === 32 || ch_ === 9) {
      // Whitespace at the end of a line is dropped.
      const start = i;
      for (;;) {
        const at = i + 1;
        const ch2 = at < source.length ? source[at] : null;
        if (!(ch2 !== null && (ch2 === 32 || ch2 === 9))) break;
        i++;
      }
      const at = i + 1;
      if (!(at < source.length && source[at] === 10)) result.add(cut(source, start, i + 1));
    } else {
      result.push(ch_);
    }
    i++;
  }
  return { kind: CowKind.Owned, value: result };
}
