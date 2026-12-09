"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";

export function join(between: string, all: Pinned<Vec<Bytes>>): Buf {
  const out = pinned(new Buf());
  const bytess = all.all();
  for (let i = 0; i < bytess.length; i++) {
    const it = bytess[i];
    if (i > 0) out.addText(between);
    out.add(it);
  }
  return out.moved();
}
