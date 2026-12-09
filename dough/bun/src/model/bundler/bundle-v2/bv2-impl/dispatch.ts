"use on demand";
import { type Bytes, NOTHING, kept } from "../../../../../rust/bytes.ts";
import { codeOfChunk } from "../../../../../rust/script.ts";
import { int, u64 } from "dough";
import type { CoreString } from "../../../../bun-core/string/index.ts";
import { Format } from "../../../../options-types/bundle-enums.ts";
import { hash } from "../../../../wyhash/index.ts";

export function encoderStringTableHandleGet(): true | null {
  return true;
}

export function encoderStringTableHandleTake(given: Lasting<u64[]>): Bytes {
  return NOTHING;
}

export function wtfStringHash(text: Bytes): u32 {
  "use inline";
  return int(hash(text) & 0xffffffffn) >>> 8;
}

export function generateCachedBytecode(
  format: Format,
  source: Bytes,
  given: CoreString,
  depth: u32,
  given2: boolean,
  given3: true | null,
): Bytes | null {
  const isKnown = format === Format.Esm || format === Format.Cjs;
  const bytes = isKnown ? codeOfChunk(source, (format as Format) === Format.Esm, depth) : undefined;
  if (bytes === undefined) return null;
  return bytes !== null ? kept(bytes) : null;
}
