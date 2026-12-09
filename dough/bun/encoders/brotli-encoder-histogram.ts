// Made by tools/from-rust/bun.sh.
import type { D } from "../highway/lanes.ts";

export function countSymbols(cpu: D, symbols: Lasting<u16[]>, counts: Lasting<u32[]>): void {
  "use inline";
  for (const symbol of symbols) {
    counts[symbol] = (counts[symbol] + 1) >>> 0;
  }
}
