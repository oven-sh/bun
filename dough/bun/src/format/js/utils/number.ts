"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, isSame, lower } from "../../../../rust/bytes.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf, ch } from "dough";
import { indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { textWithoutWhitespace } from "../../ir/builders.ts";
import type { IrFormatterFormatter } from "../../ir/formatter.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";

/**
 * - Lowercase everything: `0XAB` becomes `0xab`, `1E5` becomes `1e5`.
 * - No `+` and no leading zeros in the exponent: `1e+05` becomes `1e5`. A zero exponent is dropped.
 * - A digit before the dot: `.5` becomes `0.5`.
 * - No trailing zeros after the dot, except for one if there's nothing else: `1.50` becomes `1.5`, `1.00` becomes
 *   `1.0`.
 * - No trailing dot: `1.` becomes `1`.
 *
 * Prettier does this with regular expressions that don't handle `_`, so a separator in the wrong place keeps a rule
 * from applying: `1_0.50` becomes `1_0.5`, `1.5_0` stays.
 */
export function formatTrimmedNumber(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (text.length === 1 || text.every(x => isAsciiDigit(x))) return { kind: CowKind.Borrowed, value: text };
  const out = pinned(new Buf());
  out.reserve(text.length);
  for (const item of text) out.push(lower(item));
  let count = 0;
  for (const item of out.bytes()) {
    if (!(isAsciiDigit(item) || item === ch("."))) break;
    count++;
  }
  if (count > 0 && count < out.length && out.room[count] === ch("e")) {
    // `^([\d.]+e)(?:\+|(-))?0*(?=\d)` becomes `$1$2`
    const sign = count + 1;
    const digits = sign + bitOf(sign < out.length && (out.room[sign] === 43 || out.room[sign] === 45));
    let count2 = 0;
    for (let i = digits; i < out.length; i++) {
      if (out.room[i] !== ch("0")) break;
      count2++;
    }
    const at = digits + count2;
    const removedZeros: usize = at < out.length && isAsciiDigit(out.room[at]) ? count2 : Math.max(count2 - 1, 0);
    const at2 = digits + removedZeros;
    if (at2 < out.length && isAsciiDigit(out.room[at2])) {
      out.cut(digits, digits + removedZeros);
      if (sign < out.length && out.room[sign] === ch("+")) out.remove(sign);
    }
    // `^([\d.]+)e[+-]?0+$` becomes `$1`
    const digits2 = sign + bitOf(sign < out.length && (out.room[sign] === 43 || out.room[sign] === 45));
    if (digits2 < out.length && allFrom(digits2, out.length, i => out.room[i] === ch("0"))) out.truncate(count);
  }
  // `^\.` becomes `0.`
  if (out.length > 0 && out.room[0] === ch(".")) out.insert(0, ch("0"));
  // Angular accepts a number with more than one dot. Each of the next two rules applies at the first dot where it
  // matches.
  // `(\.\d+?)0+(?=e|$)` becomes `$1`
  let from: usize = 0;
  for (;;) {
    const out2 = out.bytes();
    if (from > out2.length) break;
    const rest = cut(out2, from);
    const index = indexOfCharUsize(rest, ch("."));
    if (index === null) break;
    const dot = from + index;
    const fraction = dot + 1;
    let count = 0;
    for (let i = fraction; i < out.length; i++) {
      if (!isAsciiDigit(out.room[i])) break;
      count++;
    }
    const fractionEnd = fraction + count;
    if (fractionEnd >= out.length || (fractionEnd < out.length && out.room[fractionEnd] === 101)) {
      const digits = fraction <= fractionEnd && fractionEnd <= out.length ? cut(out.room, fraction, fractionEnd) : NOTHING;
      let count = 0;
      for (let i = digits.length - 1; i >= 0; i--) {
        if (digits[i] !== ch("0")) break;
        count++;
      }
      const keptEnd = Math.max(fractionEnd - count, fraction + 1);
      if (keptEnd < fractionEnd) {
        out.cut(keptEnd, fractionEnd);
        break;
      }
    }
    from = fraction;
  }
  // `\.(?=e|$)` is removed
  let from2: usize = 0;
  for (;;) {
    const out2 = out.bytes();
    if (from2 > out2.length) break;
    const rest = cut(out2, from2);
    const index = indexOfCharUsize(rest, ch("."));
    if (index === null) break;
    const dot = from2 + index;
    const at = dot + 1;
    if (at >= out.length || (at < out.length && out.room[at] === 101)) {
      out.remove(dot);
      break;
    }
    from2 = dot + 1;
  }
  if (isSame(out.bytes(), text)) return { kind: CowKind.Borrowed, value: text };
  return { kind: CowKind.Owned, value: pinned(Buf.of(out.bytes())) };
}

/** A numeric literal's source text. */
export function formatNumberToken(text: Bytes): CleanedNumberLiteralText {
  return new CleanedNumberLiteralText(text);
}

class CleanedNumberLiteralText implements Value {
  constructor(readonly text: Bytes) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    textWithoutWhitespace(cowDeref_U8s(formatTrimmedNumber(this.text))).fmt(f);
  }
}
