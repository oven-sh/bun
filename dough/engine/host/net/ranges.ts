"use dough";
// For `BlockList`. Addresses of version 4 are where version 6 has them.
import { asciiLower, load64, u64, wrapU64 } from "dough";
import { numberOf4, parse6 } from "../../../bun/net/address.ts";

const enum Rule {
  Compares = 1,
  BeginsInSix = 2,
  EndsInSix = 4,
}

function isMapped(high: u64, low: u64): boolean {
  return high === 0n && low >> 32n === 0xffffn;
}

function upTo(text: string, stop: string): string {
  const at = text.indexOf(stop);
  return at < 0 ? text : text.slice(0, at);
}

function half(bytes: Uint8Array, from: 0 | 8): u64 {
  let all = 0n;
  for (let i = from; i < from + 8; i++) all = wrapU64(all << 8n) | u64(bytes[i]);
  return all;
}

/** Five numbers for each: the halves of the first address and of the last one, and `Rule` */
export function isInRanges(ranges: Uint8Array, address: string, family: string): boolean {
  const named = family === "ipv4" || family === "ipv6" ? family : asciiLower(family);
  if (named !== "ipv4" && named !== "ipv6") return false;
  const isSix = named === "ipv6";
  let high = 0n, low = 0n;
  if (isSix) {
    const bytes = parse6(upTo(upTo(address, "\0"), "%"));
    if (bytes === null) return false;
    high = half(bytes, 0);
    low = half(bytes, 8);
  } else {
    let four = numberOf4(address, 0);
    if (four < 0) four = numberOf4(upTo(address, "\0"), 0);
    if (four < 0) return false;
    low = 0xffff00000000n | u64(four);
  }
  for (let at = 0; at + 40 <= ranges.length; at += 40) {
    const a = load64(ranges, at), b = load64(ranges, at + 8), y = load64(ranges, at + 16), z = load64(ranges, at + 24);
    if (high < a || (high === a && low < b) || high > y || (high === y && low > z)) continue;
    const how = load64(ranges, at + 32), has = (bit: Rule): boolean => (how & u64(bit)) !== 0n;
    const suits = (isEndMapped: boolean, end: Rule): boolean => (isEndMapped && isMapped(high, low)) || (isSix && has(end));
    if (!has(Rule.Compares) || (suits(isMapped(a, b), Rule.BeginsInSix) && suits(isMapped(y, z), Rule.EndsInSix))) return true;
  }
  return false;
}
