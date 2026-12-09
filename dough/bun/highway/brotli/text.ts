"use dough";
"use on demand";
// From src/jsc/bindings/highway_brotli.cpp
import { add, and, andNot, as32, at128, eq, gtSigned, lane, load, or, requires, splat8, sub, sum8, u8x16 } from "dough";
import type { D } from "../lanes.ts";

/** Of the sequences in UTF-8 that start in the first 48 bytes, but for control characters. Surrogates count. */
export function textLength(d: D, bytes: Uint8Array): u32 {
  "use inline";
  requires(bytes.length >= 51);
  const e = at128(d);
  let sums = splat8(e, 0);
  for (let i = 0; i < 48; i += 16) {
    const lead = load(e, bytes, i),
      next = load(e, bytes, i + 1);
    const from = (some: u8x16, least: u8): u8x16 => gtSigned(some, splat8(e, (least - 1) & 255));
    const is = (byte: u8): u8x16 => eq(lead, splat8(e, byte));
    const leads = (least: u8, end: u8, length: u8): u8x16 => and(andNot(from(lead, least), from(lead, end)), splat8(e, length));
    const isOutOfRange = or(or(andNot(is(0xe0), from(next, 0xa0)), andNot(is(0xf0), from(next, 0x90))), and(is(0xf4), from(next, 0x90)));
    const notTwo = or(from(next, 0xc0), isOutOfRange);
    const notThree = or(notTwo, from(load(e, bytes, i + 2), 0xc0));
    const notFour = or(notThree, from(load(e, bytes, i + 3), 0xc0));
    sums = sub(sums, or(from(lead, 0x20), andNot(from(lead, 9), from(lead, 14))));
    sums = add(
      sums,
      or(or(andNot(leads(0xc2, 0xe0, 2), notTwo), andNot(leads(0xe0, 0xf0, 3), notThree)), andNot(leads(0xf0, 0xf5, 4), notFour)),
    );
  }
  const halves = as32(sum8(sums));
  return (lane(halves, 0) + lane(halves, 2)) & 255;
}
