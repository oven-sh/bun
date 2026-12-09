"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { boxU8sEqPartialEq } from "../common/answers.ts";

export function equivalent<Q>(a: Q, b: Q, eq: (self: Q, other: Q) => boolean): boolean {
  return eq(a, b);
}

export function equivalent2(a: Bytes, b: Bytes, borrow: (nameKey: Bytes) => Bytes): boolean {
  return boxU8sEqPartialEq(a, borrow(b));
}

export function equivalent_U8sVecU8(a: Bytes, b: Pinned<Buf>): boolean {
  return boxU8sEqPartialEq(a, b.bytes());
}
