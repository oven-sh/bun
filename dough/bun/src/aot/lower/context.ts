"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { Cursor, NewCodePointIterator } from "../../bun-core/string/immutable.ts";
import { FIRST_ASCII, LAST_ASCII, bmpEscape, surrogatePairEscape } from "../../bun-core/string/index.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";

export function regexpPatternAsPrinted(written: Bytes): Cow<Bytes, Pinned<Buf>> {
  const isPrintedAsWritten = (character: u32): boolean => character >= FIRST_ASCII && character <= LAST_ASCII;
  if (written.every(x => isPrintedAsWritten(x))) return { kind: CowKind.Borrowed, value: written };
  const printed = pinned(new Buf(written.length * 2));
  const characters = NewCodePointIterator.init(written);
  let cursor = Cursor.default();
  for (;;) {
    const ref = new Ref<Cursor>(cursor);
    const result = characters.next(ref);
    cursor = ref.value;
    if (!result) break;
    const character = cursor.c >>> 0;
    if (isPrintedAsWritten(character)) printed.push(character & 255);
    else if (character <= 0xffff) printed.add(bmpEscape(character));
    else printed.add(surrogatePairEscape(character));
  }
  return { kind: CowKind.Owned, value: printed };
}

export const enum SourceKindTag {
  Program,
  RuntimeModule,
  RuntimeFunctions,
}
export type SourceKind =
  | { readonly kind: SourceKindTag.Program }
  | { readonly kind: SourceKindTag.RuntimeModule }
  | { readonly kind: SourceKindTag.RuntimeFunctions };
