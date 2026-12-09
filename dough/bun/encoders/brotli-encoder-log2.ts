// Made by tools/from-rust/bun.sh.
import { bitsOf32 } from "dough";
import type { D } from "../highway/lanes.ts";
import { ONE } from "./tables.ts";

/** Plus 127, with 23 bits after the point. Off by up to 0.012. Many multiplications in a row make some CPUs lower their clock. */
export function fixedPointLog2(cpu: D, value: f32): i32 {
  "use inline";
  const bits = bitsOf32(value) | 0;
  const quarter = (bits & ((ONE - 1) | 0)) >> 2;
  return (
    (bits +
      Math.min(
        Math.min((quarter + (0 + Math.trunc(ONE / 100))) | 0, (0 + Math.trunc(ONE / 4) - quarter) | 0),
        0 + Math.trunc((Math.imul(ONE, 2) | 0) / 25),
      )) |
    0
  );
}
