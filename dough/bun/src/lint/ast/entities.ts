"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, cut, isAsciiAlphanumeric } from "../../../rust/bytes.ts";
import { isDigit, saturatingAddU32, saturatingMulU32, toDigit } from "../../../rust/integers.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch } from "dough";
import { jsxentityGet } from "../../ast/lexer-tables.ts";
import { indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { pushCodepointWtf8Joined } from "../../bun-core/string/immutable/wtf8-text.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";

/**
 * typescript-estree's `unescapeStringLiteralText`: decodes `&name;`, `&#10;` and `&#xA;` in `text`
 * and leaves unknown references unchanged. With `isEspree` it follows acorn-jsx's
 * `jsx_readEntity` instead, which reads at most ten characters after the `&` and decodes with
 * `String.fromCharCode`.
 */
export function unescape(text: Bytes, isEspree: boolean): Cow<Bytes, Pinned<Buf>> {
  const first = indexOfCharUsize(text, ch("&"));
  if (first === null) return { kind: CowKind.Borrowed, value: text };
  const before = cut(text, 0, first);
  const rest = cut(text, first);
  let rest2 = rest;
  const out = pinned(new Buf(text.length));
  out.add(before);
  // `rest` starts with `&`.
  for (;;) {
    if (rest2.length < 1) break;
    const after = cut(rest2, 1);
    let count = 0;
    for (const item of after) {
      if (!(isAsciiAlphanumeric(item) || item === ch("#"))) break;
      count++;
    }
    const item2 = cut(after, 0, count);
    const tail = cut(after, count);
    let decoded: [u32, Bytes] | null = null;
    if (tail.length >= 1 && tail[0] === ch(";")) {
      const tail2 = cut(tail, 1);
      if (!isEspree || item2.length < 10) {
        const point = codePoint(item2, isEspree);
        decoded = point !== null ? [point, tail2] : null;
      }
    }
    if (decoded !== null) {
      const [c, tail] = decoded;
      // Two surrogate halves join into a pair, as in a JavaScript string.
      pushCodepointWtf8Joined(out, c);
      rest2 = tail;
    } else {
      out.push(ch("&"));
      rest2 = after;
    }
    const at = indexOfCharUsize(rest2, ch("&")) ?? rest2.length;
    const plain = cut(rest2, 0, at);
    const next = cut(rest2, at);
    out.add(plain);
    rest2 = next;
  }
  return { kind: CowKind.Owned, value: out };
}

/** The code point that `&item;` decodes to. */
function codePoint(bytes: Bytes, isEspree: boolean): u32 | null {
  if (bytes.length >= 2 && bytes[0] === ch("#") && bytes[1] === ch("x")) {
    const hex = cut(bytes, 2);
    const f = (digits: Bytes, radix: u32): u32 | null => {
      if (digits.length === 0 || !digits.every(x => isDigit(x, radix))) return null;
      let value: u32 = 0;
      for (const digit of digits) {
        const digit2 = toDigit(digit, radix);
        if (digit2 === null) return null;
        value = saturatingAddU32(saturatingMulU32(value, radix), digit2);
      }
      if (isEspree) return value & 0xffff;
      return value <= 0x10ffff ? value : null;
    };
    return f(hex, 16);
  }
  if (bytes.length >= 1 && bytes[0] === ch("#")) {
    const decimal = cut(bytes, 1);
    const f = (digits: Bytes, radix: u32): u32 | null => {
      if (digits.length === 0 || !digits.every(x => isDigit(x, radix))) return null;
      let value: u32 = 0;
      for (const digit of digits) {
        const digit2 = toDigit(digit, radix);
        if (digit2 === null) return null;
        value = saturatingAddU32(saturatingMulU32(value, radix), digit2);
      }
      if (isEspree) return value & 0xffff;
      return value <= 0x10ffff ? value : null;
    };
    return f(decimal, 10);
  }
  const x = jsxentityGet(bytes);
  return x !== null ? x >>> 0 : null;
}
