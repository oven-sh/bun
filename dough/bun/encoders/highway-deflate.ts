// Made by tools/from-rust/bun.sh.
import { bitsOf32 } from "dough";
import type { D } from "../highway/lanes.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { nextPowerOfTwo } from "../rust/integers.ts";
import { reserveExactlyU16 } from "../rust/spare.ts";
import { DeflateBits, DeflateTable } from "./records.ts";
import { Links } from "./records-2.ts";
import { MISSING } from "./tables-5.ts";

/** The exponent of a float and its next bit make the symbol of a distance, but that the first two are swapped. */
export function tokenForMatch(cpu: D, len: u32, distance: u32): u32 {
  const scaled = distance === 1 ? 3 : Math.imul(2, (distance - 1) >>> 0) >>> 0;
  return ((bitsOf32(Math.fround(scaled)) << 1) | (253 + len)) >>> 0;
}

export function deflateBitsDefault(cpu: D): DeflateBits {
  return new DeflateBits(0n, 0);
}

export function linksDefault(cpu: D): Pinned<Links> {
  return pinned(new Links(new Vec<u16>(), 0, 0, false));
}

export function linksTryReserve(cpu: D, links: Pinned<Links>, positions: usize): true | null {
  links.len = 0;
  reserveExactlyU16(links.ring, Math.min(nextPowerOfTwo(positions + 16), 0x8000) + 8);
  return true;
}

export function linksClear(cpu: D, links: Pinned<Links>): void {
  links.len = 0;
  links.didPay = false as boolean;
}

export function deflateTableDefault(cpu: D): Pinned<DeflateTable> {
  return pinned(new DeflateTable(new Vec<u32>(), 0, 0));
}

/** In 256ths. The bits of a float are nearly it. */
export function deflateLog2(cpu: D, value: u32): u32 {
  const bits = bitsOf32(Math.fround(Math.max(value, 1))) >>> 15;
  return (((bits - 32512) >>> 0) + MISSING()[(bits >> 4) % 16]) >>> 0;
}
