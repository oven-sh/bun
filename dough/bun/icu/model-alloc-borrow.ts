// Made by tools/from-rust/bun.sh.
import { Buf } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { CowU8sKind } from "./records-2.ts";
import type { CowU8s } from "./records-2.ts";

export function cowDefault_U8s(): CowU8s {
  "use inline";
  return { kind: CowU8sKind.Owned, value: pinned(new Buf()) };
}
