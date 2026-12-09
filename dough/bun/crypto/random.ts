"use dough";
import { fillRandomly } from "dough";
import type { Hidden } from "./bytes.ts";
import { chacha20 } from "./chacha.ts";

export function randomSecret(length: int): Hidden {
  const bytes: Hidden = new Uint8Array(length);
  fillRandomly(bytes);
  return bytes;
}

/** The kernel only gives the key, which serves once. */
export function fillQuickly(bytes: Uint8Array): void {
  const key = randomSecret(44);
  for (let at = 0; at < bytes.length; at += 1 << 30) {
    const part = bytes.subarray(at, at + (1 << 30));
    chacha20(key.subarray(0, 32), (at / 64) >>> 0, key.subarray(32), part, part);
  }
}
