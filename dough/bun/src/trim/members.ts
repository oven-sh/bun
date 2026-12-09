"use on demand";
import { pinned } from "../../rust/vec.ts";
import { u64 } from "dough";
import { Room8U64 } from "./records.ts";

export function copied8U64(x: Lasting<u64[]>): Lasting<u64[]> {
  "use inline";
  return pinned(new Room8U64(x.slice())).all;
}
