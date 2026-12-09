"use on demand";
import { trimAscii } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { parseUsize } from "../../rust/integers.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import { latin1 } from "dough";
import { getTotalMemorySize } from "../model/core.ts";
import { cgroupMemoryLimit } from "../runtime/cli/lint-js.ts";

/** Parses a limit file. `max` means no limit. */
export function parse(text: Bytes): usize | null {
  "use inline";
  const bytes = trimAscii(text);
  if (!isUtf8(bytes)) return null;
  return parseUsize(latin1(bytes), 10);
}

/** Total memory of the machine or the container. */
export function ofMachineOrContainer(): usize {
  "use inline";
  const machine = getTotalMemorySize();
  const memoryLimit = cgroupMemoryLimit();
  return memoryLimit !== null ? Math.min(memoryLimit, machine) : machine;
}
