"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { timeOfDate } from "../../../rust/script.ts";

export function Bun__parseDateTimeString(bytes: Bytes, length: usize): number {
  return timeOfDate(bytes.subarray(0, length));
}
