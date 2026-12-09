"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import type { Aim } from "../../../rust/pointers.ts";
import type { Transpiler } from "../../bundler/transpiler.ts";
import type { Result } from "../../resolver/result.ts";

/** The resolver counts in 32 bits. */
export function resolveEntryPoint(it: Transpiler, name: Bytes, room: Aim<Pinned<Buf> | null>): Result {
  "use inline";
  return it.resolveEntryPoint2(name.length > 0x40000000 ? name.subarray(0, 0x100000) : name, room);
}
