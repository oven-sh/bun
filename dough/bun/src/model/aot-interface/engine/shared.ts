"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { errorInPattern } from "../../../../rust/compiling.ts";

export type EngineModuleId = u32;

export function describeRegexpSyntaxError(pattern: Bytes, flags: Bytes): Pinned<Buf> | null {
  return errorInPattern(pattern, flags);
}
