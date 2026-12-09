"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { u64 } from "dough";
import { fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";

export function stringTableHashOf(bytes: Bytes): u64 {
  "use inline";
  const state = fxBuildHasherBuildHasher();
  state.writeUsize(bytes.length);
  state.write(bytes);
  return state.finish();
}
