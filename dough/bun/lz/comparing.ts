"use dough";
import { clz64, ctz64, equalBits, isInside, load, requires, wrapU64 } from "dough";
import type { Cpu } from "dough";

/** A bit for each of 64 bytes */
export function differing<W extends Width>(d: Cpu<W>, bytes: Uint8Array, a: usize, b: usize): u64 {
  "use inline";
  requires(a + 64 <= bytes.length && b + 64 <= bytes.length);
  let equal = equalBits(load(d, bytes, a), load(d, bytes, b));
  if (d.bytes === 32) equal |= wrapU64(equalBits(load(d, bytes, a + 32), load(d, bytes, b + 32)) << 32n);
  if (d.bytes === 16) {
    equal |= wrapU64(equalBits(load(d, bytes, a + 16), load(d, bytes, b + 16)) << 16n);
    equal |= wrapU64(equalBits(load(d, bytes, a + 32), load(d, bytes, b + 32)) << 32n);
    equal |= wrapU64(equalBits(load(d, bytes, a + 48), load(d, bytes, b + 48)) << 48n);
  }
  return equal ^ 0xffffffffffffffffn;
}

/** Where what is like the bytes `far` in front of it ends, at most at `end` */
export function endOfMatch<W extends Width>(d: Cpu<W>, bytes: Uint8Array, from: usize, end: usize, far: usize): usize {
  "use inline";
  let at = from;
  for (; at < end && at >= far && at + 64 <= bytes.length; at += 64) {
    const bits = differing(d, bytes, at, at - far);
    if (bits !== 0n) return Math.min(at + ctz64(bits), end);
  }
  return Math.min(at, end);
}

/** The same backwards, at most to `least` */
export function startOfMatch<W extends Width>(d: Cpu<W>, bytes: Uint8Array, from: usize, least: usize, far: usize): usize {
  "use inline";
  let at: int = from;
  for (; at > least && isInside(at - 64, bytes.length - 63) && isInside(at - 64 - far, bytes.length - 63); at -= 64) {
    const bits = differing(d, bytes, at - 64, at - 64 - far);
    if (bits !== 0n) return Math.max(at - clz64(bits), least);
  }
  return Math.max(at, least);
}
