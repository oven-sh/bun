"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { isSameList } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { pushWtf8 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";

/** `a + b`. If the two halves of a surrogate pair meet, they become one code point. */
export function jsStringConcat(a: Cow<Bytes, Pinned<Buf>>, b: Cow<Bytes, Pinned<Buf>>): Cow<Bytes, Pinned<Buf>> {
  if (cowDeref_U8s(a).length === 0) return b;
  if (cowDeref_U8s(b).length === 0) return a;
  const text: Pinned<Buf> = a.kind === CowKind.Borrowed ? Buf.of(a.value) : a.value;
  pushWtf8(text, cowDeref_U8s(b));
  return { kind: CowKind.Owned, value: text };
}

/** The first index at or after `from` where `needle` occurs in `units`. */
export function indexOf(units: Lasting<u16[]>, needle: Lasting<u16[]>, from: usize): usize | null {
  if (units.length < needle.length) return null;
  const last = units.length - needle.length;
  const end = last + 1;
  let found: usize | null = null as usize | null;
  for (let item = from; item < end; item++) {
    if (units.length - item >= needle.length && isSameList(subarray(units, item, item + needle.length), needle, (x, y) => x === y)) {
      found = item;
      break;
    }
  }
  return found;
}

/** The last index at or before `from` where `needle` occurs in `units`. */
export function lastIndexOf(units: Lasting<u16[]>, needle: Lasting<u16[]>, from: usize): usize | null {
  if (units.length < needle.length) return null;
  const last = units.length - needle.length;
  const end = Math.min(last, from) + 1;
  let found: usize | null = null as usize | null;
  for (let item = end - 1; item >= 0; item--) {
    if (units.length - item >= needle.length && isSameList(subarray(units, item, item + needle.length), needle, (x, y) => x === y)) {
      found = item;
      break;
    }
  }
  return found;
}
