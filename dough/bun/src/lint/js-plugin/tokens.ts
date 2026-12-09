"use on demand";
"use among threads";
import { Buf, bytesOf16 } from "../../../rust/buf.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { indexOfAny, wtf8ToUtf16Alloc } from "../../bun-core/string/immutable.ts";
import type { Utf16OffsetTable } from "../../bun-core/string/immutable/utf16-offsets.ts";
import { jsxTextValueOf } from "../ast/expr.ts";
import { Dialect, dialectOf } from "../estree/index.ts";
import { wireWords } from "./wire.ts";
import type { File } from "../runner.ts";
import { TokenKind, type Tokens, comments, tokens } from "../tokens/index.ts";
import { CowKind } from "../../model/alloc/borrow.ts";

function writeList(tokens: Pinned<Tokens>, offsets: Utf16OffsetTable, out: Pinned<Buf>): void {
  const iterator = pinned(tokens.copy());
  let count = 0;
  while (iterator.next() !== null) count++;
  wireWords(out, [count >>> 0]);
  out.reserve(count * 9 + 3);
  const tokensIterator = pinned(tokens.copy());
  for (let token = tokensIterator.next(); token !== null; token = tokensIterator.next()) out.add32(offsets.toUtf16(token.raw.start));
  const iterator2 = pinned(tokens.copy());
  for (let token = iterator2.next(); token !== null; token = iterator2.next()) out.add32(offsets.toUtf16(token.raw.end));
  const iterator3 = pinned(tokens.copy());
  for (let next = iterator3.next(); next !== null; next = iterator3.next()) out.push(next.raw.kind);
  out.resize(out.length + ((4 - (count % 4)) % 4), 0);
}

/**
 * Appends the `value` of each token whose value isn't a slice of the source, because espree decodes it. The layout is
 * the count, `[token index, start, end]` for each, then the UTF-16 code units that `start` and `end` index into,
 * padded with zeros to a multiple of 4 bytes.
 */
function writeDecodedValues(file: File, out: Pinned<Buf>): void {
  // oxlint decodes names the way espree does.
  const canHaveAny = (dialectOf(file) === Dialect.Espree || file.language.isOxlint) && indexOfAny(file.hir.text, letters("\\&\r")) !== null;
  if (!canHaveAny) {
    wireWords(out, [0]);
    return;
  }
  const entries = pinned(new Vec<u32>());
  const units = pinned(new Vec<u16>());
  let isAfterEquals: boolean = false;
  const iterator = pinned(tokens(file));
  let count = 0;
  for (let token = iterator.next(); token !== null; token = iterator.next()) {
    const i = count++;
    const isAttribute = isAfterEquals;
    isAfterEquals = token.isPunctuator("=");
    // An attribute's string keeps its source text. With oxlint, all JSX text does.
    const kind = token.raw.kind;
    if (kind === TokenKind.JsxText && (isAttribute || file.language.isOxlint)) continue;
    const value = kind === TokenKind.JsxText ? jsxTextValueOf(token.text(), true) : token.decodedValue();
    if (value.kind !== CowKind.Owned) continue;
    const value2 = value.value;
    const start = units.length;
    const value3 = wtf8ToUtf16Alloc(value2.bytes());
    if (value3 !== null) {
      units.add(value3.all());
    } else {
      for (const item of value2.bytes()) units.push(item);
    }
    entries.pushAll(i >>> 0, start, units.length);
  }
  wireWords(out, [Math.trunc(entries.length / 3)]);
  wireWords(out, entries.all());
  for (const part of units.all()) {
    for (const item of bytesOf16(part)) out.push(item);
  }
  out.resize(out.length + (units.length % 2) * 2, 0);
}

/** Appends the tokens, then the comments, then the values that espree decodes. */
export function write(file: File, offsets: Utf16OffsetTable, out: Pinned<Buf>): void {
  writeList(tokens(file), offsets, out);
  writeList(comments(file), offsets, out);
  writeDecodedValues(file, out);
}

export function writeComments(file: File, offsets: Utf16OffsetTable, out: Pinned<Buf>): void {
  writeList(comments(file), offsets, out);
}
