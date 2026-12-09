"use on demand";
"use among threads";
import { pinned } from "../../rust/vec.ts";
import { u64 } from "dough";

export function filled256U64(x: u64): Lasting<u64[]> {
  "use inline";
  return pinned(new Room256U64(new Array<u64>(256).fill(x))).all;
}

class Room256U64 implements Value {
  constructor(readonly all: Inline<Lasting<u64[]>, 256>) {}
}
