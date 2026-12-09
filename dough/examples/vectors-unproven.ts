"use dough";
import { load, simd256, store } from "dough";

function copy(bytes: Uint8Array): void {
  const d = simd256();
  if (d !== null) store(bytes, 0, load(d, bytes, 32));
}

copy(new Uint8Array(64));
