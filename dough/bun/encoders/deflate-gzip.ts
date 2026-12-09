// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { listed } from "../rust/buf.ts";
import { MAGIC_AND_METHOD } from "./tables.ts";

/** With no name and no time. */
export function plainHeader(cpu: D, effort: u8, system: u8): Bytes {
  const a = MAGIC_AND_METHOD()[0];
  const b = MAGIC_AND_METHOD()[1];
  const c = MAGIC_AND_METHOD()[2];
  return listed([a, b, c, 0, 0, 0, 0, 0, effort, system]);
}
