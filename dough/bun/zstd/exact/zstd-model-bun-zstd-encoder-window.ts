// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../../rust/bytes.ts";
import { ctz32 } from "../../rust/numbers.ts";
import type { D } from "../../highway/lanes.ts";
import { equalSixteen } from "../../highway/stages/coding.ts";
import { History } from "./records-2.ts";
import { historyCompareBytes } from "./zstd-encoder-window.ts";

export function matchLenIn(cpu: D, it: Pinned<History>, position: u32, run: Bytes, at: u32): u32 {
  "use inline";
  const prefix = it.prefix;
  let end: u32 = position;
  let at6: u32 = at;
  while (end + 16 <= prefix.length && at6 + 16 <= run.length) {
    const different = ~equalSixteen(cpu, prefix, end, run, at6) & 0xffff;
    if (different !== 0) return (((end + ctz32(different | 65536)) >>> 0) - position) >>> 0;
    end = (end + 16) >>> 0;
    at6 = (at6 + 16) >>> 0;
  }
  return (((end - position) >>> 0) + historyCompareBytes(cpu, prefix, end, run, at6)) >>> 0;
}
