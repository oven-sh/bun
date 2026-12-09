"use on demand";
import { nanoseconds } from "../../../../rust/system.ts";
import { Wide } from "../../../../rust/wide.ts";

export function nanoTimestamp(): Wide {
  return new Wide(nanoseconds(false), 0n);
}
