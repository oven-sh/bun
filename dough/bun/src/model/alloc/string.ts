"use on demand";
import { charIn, startIn, utf8Of } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { lenUtf8Char } from "../../../rust/rare.ts";
import { latin1 } from "dough";
import { type Cow, CowKind } from "./borrow.ts";
import { Utf8Chunks } from "../core/str/lossy.ts";

export function pop(it: Ref<string>): u32 | null {
  const text = it.value;
  let last: u32 | null = null;
  for (let next: usize = text.length; next > 0;) {
    const at = startIn(text, next);
    const char = charIn(text, at);
    next = at;
    last = char[0];
    break;
  }
  if (last === null) return null;
  const len = it.value.length - lenUtf8Char(last);
  if (len < it.value.length) {
    const first = it.value.slice(0, len);
    it.value = first;
  }
  return last;
}

export function fromUtf8Lossy(bytes: Bytes): Cow<string, string> {
  let out: string = "";
  const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(bytes);
  for (let chunk = iterator.next(); chunk !== null; chunk = iterator.next()) {
    out += latin1(chunk.valid);
    if (chunk.invalid.length !== 0) out += utf8Of(65533);
  }
  return { kind: CowKind.Owned, value: out };
}
