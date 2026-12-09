// Made by tools/from-rust/bun.sh.
import { subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import type { D } from "../highway/lanes.ts";

export function splitOffFirst_U64(cpu: D, all: Ref<Lasting<u64[]>>): u64 | null {
  if (!(all.value.length > 0)) return null;
  const first = all.value[0];
  const rest: Lasting<u64[]> = subarray(all.value, 1);
  all.value = rest;
  return first;
}
