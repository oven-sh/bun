"use on demand";
"use among threads";
import { pinned } from "../../rust/vec.ts";
import { u64 } from "dough";
import { Room3U64 } from "../common/records.ts";
import { Room24U64 } from "./records.ts";

export function copied24U64(x: Lasting<u64[]>): Lasting<u64[]> {
  "use inline";
  return pinned(new Room24U64(x.slice())).all;
}

export function copied3U64(x: Lasting<u64[]>): Lasting<u64[]> {
  "use inline";
  return pinned(new Room3U64(x.slice())).all;
}

export function filled12U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room12U32(new Array<u32>(12).fill(x))).all;
}

class Room12U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 12>) {}
}
