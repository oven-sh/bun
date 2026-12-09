// Made by tools/from-rust/bun.sh.
import { load16, load64, store16, store64 } from "dough";
import type { D } from "../../highway/lanes.ts";
import { copy16 } from "../../rust/buf.ts";

export function put2(cpu: D, to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  store16(to, at + 0, load16(from, 0));
}

export function put3(cpu: D, to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  to[at + 2] = from[2];
  store16(to, at + 0, load16(from, 0));
}

export function put32(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  copy16(to, at + 16, from, 16);
  copy16(to, at + 0, from, 0);
}

export function put8(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  store64(to, at + 0, load64(from, 0));
}
