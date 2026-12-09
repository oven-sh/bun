"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { usizeLt } from "../../common/answers.ts";

export function maxByKey(a: Bytes, b: Bytes, f: (a: Bytes) => usize): Bytes {
  "use inline";
  if (usizeLt(f(b), f(a))) return a;
  return b;
}
