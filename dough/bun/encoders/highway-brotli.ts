// Made by tools/from-rust/bun.sh.
import type { D } from "../highway/lanes.ts";
import { pinned } from "../rust/vec.ts";
import { BrotliRung, BrotliSums, Description } from "./records.ts";

export function brotliSumsDefault(cpu: D): Pinned<BrotliSums> {
  return pinned(
    new BrotliSums(
      [0, 0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0, 0],
    ),
  );
}

export function descriptionDefault(cpu: D): Description {
  return new Description(0, 0, 0, 0, 0, 0);
}

export function brotliRungDefault(cpu: D): Pinned<BrotliRung> {
  return pinned(new BrotliRung(0, 0, 0, 0, 0));
}
