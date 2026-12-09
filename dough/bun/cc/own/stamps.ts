// By these a file is known to be as it was.
import type { Stats } from "node:fs";
import { Digest, digestOf as bytesOfDigest } from "../../crypto/hash.ts";
import { wyhash } from "../../hash/wyhash.ts";

export const stampOf = (it: Stats): string => `${it.size},${it.ino},${it.mtimeMs},${it.ctimeMs}`;

export const sumOf = (bytes: Uint8Array): string => wyhash(0n, bytes).toString(36);

/** 32 digits */
export function digestOf(bytes: Uint8Array): string {
  const all = bytesOfDigest(Digest.Sha256, bytes);
  let digits = "";
  for (let i = 0; i < 16; i++) digits += "0123456789abcdef"[all[i] >> 4] + "0123456789abcdef"[all[i] & 15];
  return digits;
}
