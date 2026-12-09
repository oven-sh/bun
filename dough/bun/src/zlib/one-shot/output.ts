"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";

export const enum OutputKind {
  /** What follows the result may be overwritten too. */
  Slice,
  /** Appends at most `limit` bytes, and none on failure. It only reallocates if they do not fit. */
  Vec,
}
export type Output =
  | { readonly kind: OutputKind.Slice; readonly value: Bytes }
  | { readonly kind: OutputKind.Vec; readonly vec: Pinned<Buf>; readonly limit: usize };
