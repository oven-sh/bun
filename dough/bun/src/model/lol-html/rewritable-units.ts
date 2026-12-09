"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { CowKind } from "../alloc/borrow.ts";
import { fromUtf8Lossy } from "../alloc/string.ts";

export function shown(bytes: Bytes): string {
  "use inline";
  const cow = fromUtf8Lossy(bytes);
  const x = cow.kind === CowKind.Borrowed ? cow.value : cow.value;
  return x;
}
