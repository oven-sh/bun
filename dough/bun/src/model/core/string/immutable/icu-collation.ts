"use on demand";
import type { Bytes } from "../../../../../rust/bytes.ts";
import { orderOf } from "../../../../../rust/core.ts";
import { collate } from "../../../../../rust/texts.ts";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { int } from "dough";
import { wtf8DecodedUnits } from "../../../../bun-core/string/immutable/wtf8-text.ts";

export function icuCollationCollate(a: Bytes, b: Bytes, isNumericAndBase: boolean): int {
  const iterator = wtf8DecodedUnits(a);
  const a2 = pinned(new Vec<u16>());
  for (let next: u16 | null = iterator.next(); next !== null; next = iterator.next()) a2.push(next);
  const iterator2 = wtf8DecodedUnits(b);
  const b2 = pinned(new Vec<u16>());
  for (let next: u16 | null = iterator2.next(); next !== null; next = iterator2.next()) b2.push(next);
  return orderOf(collate(a2.all(), b2.all(), isNumericAndBase), 0);
}
