"use dough";
// URLs that are spelled as the parser would spell them
import {
  and,
  as16,
  as8,
  ctz64,
  eq,
  equalBits,
  gt,
  isZero,
  load,
  load64,
  loadPart,
  or,
  popcount64,
  repeat,
  shr,
  shuffle,
  splat8,
  sub,
  topBits,
  u64,
  u8x16,
} from "dough";
import { wrapU64 } from "dough";
import type { Cpu } from "dough";
import { lowBits } from "../simd/squeeze.ts";
import { dotted, endsInNumber } from "./hosts.ts";
import { Scheme, Url } from "./url.ts";

const ALL = 0xffffffffffffffffn;

function schemeAt(s: Uint8Array): Scheme {
  const first = load64(s, 0);
  if (first === 0x2f2f3a7370747468n) return Scheme.Https;
  if ((first & 0xffffffffffffffn) === 0x2f2f3a70747468n) return Scheme.Http;
  if (first === 0x2f2f2f3a656c6966n) return Scheme.File;
  if ((first & 0xffffffffffffn) === 0x2f2f3a737377n) return Scheme.Wss;
  return (first & 0xffffffffffn) === 0x2f2f3a7377n ? Scheme.Ws : Scheme.Other;
}

function isUsualPort(digits: Uint8Array, scheme: Scheme): boolean {
  if (digits.length === 0 || digits.length > 5 || (digits[0] === 48 && digits.length > 1)) return false;
  let port = 0;
  for (let i = 0; i < digits.length; i++) port = (port * 10 + digits[i] - 48) & 0xfffff;
  return port <= 65535 && port !== (scheme === Scheme.Http || scheme === Scheme.Ws ? 80 : 443);
}

/** A long `data:` with neither query nor hash */
function dataAsItIs<W extends Width>(d: Cpu<W>, text: string, s: Uint8Array): Url | null {
  if (s.length < 256 || (load64(s, 0) & 0xffffffffffn) !== 0x3a61746164n || s[5] === 47 || s[s.length - 1] === 32) return null;
  const odd = (at: int): U8<W> => {
    const v = load(d, s, at);
    return or(gt(sub(v, splat8(d, 32)), splat8(d, 94)), or(eq(v, splat8(d, 35)), eq(v, splat8(d, 63))));
  };
  for (let at = 0; at + 2 * d.bytes <= s.length; at += 2 * d.bytes) if (!isZero(or(odd(at), odd(at + d.bytes)))) return null;
  if (!isZero(or(odd(s.length - 2 * d.bytes), odd(s.length - d.bytes)))) return null;
  const url = new Url();
  url.href = text;
  url.isOpaque = true;
  url.schemeEnd = 4;
  url.userEnd = url.passwordEnd = url.hostStart = url.hostEnd = url.portEnd = url.pathStart = 5;
  url.pathEnd = url.queryEnd = s.length >>> 0;
  return url;
}

/** Null if it takes a closer look. `s` has a byte for each character of `text`. */
export function asItIs<W extends Width>(d: Cpu<W>, text: string, s: Uint8Array): Url | null {
  const scheme = s.length < 8 ? Scheme.Other : schemeAt(s);
  if (scheme === Scheme.Other) return dataAsItIs(d, text, s);
  /** A bit for each of the 64 bytes from `at` on */
  const where = (at: usize, test: (v: U8<W>) => u64): u64 => {
    const part = (i: Int<0, 48>): u64 =>
      at + i < s.length ? wrapU64(test(loadPart(d, s, at + i, Math.min(s.length - at - i, d.bytes))) << u64(i)) : 0n;
    return d.bytes === 64 ? part(0) : d.bytes === 32 ? part(0) | part(32) : part(0) | part(16) | part(32) | part(48);
  };
  const equal = (at: usize, c: u8): u64 => where(at, v => equalBits(v, splat8(d, c)));
  const within = (first: u8, count: u8): u64 => where(0, v => topBits(gt(splat8(d, count), sub(v, splat8(d, first)))));
  const start = scheme === Scheme.Https ? 8 : scheme === Scheme.Wss ? 6 : scheme === Scheme.Ws ? 5 : 7;
  const end = Math.min(ctz64((equal(0, 47) | equal(0, 63) | equal(0, 35)) >> u64(start)) + start, s.length);
  if (end >= 64 || (end < s.length && s[end] !== 47)) return null;
  const authority = lowBits(end) ^ lowBits(start);
  const ats = equal(0, 64) & authority,
    colons = equal(0, 58) & authority,
    digits = within(48, 10),
    dashes = equal(0, 45) & authority;
  if ((authority & ((within(97, 26) | digits | within(45, 2) | ats | colons) ^ ALL)) !== 0n || (dashes & (dashes >> 1n)) !== 0n)
    return null;
  const passwordEnd = ats === 0n ? start : ctz64(ats);
  const hostStart = ats === 0n ? start : passwordEnd + 1;
  const split = colons & lowBits(passwordEnd),
    beforePort = colons ^ split;
  const userEnd = split === 0n ? passwordEnd : ctz64(split);
  const hostEnd = beforePort === 0n ? end : ctz64(beforePort);
  if (popcount64(ats) > 1 || popcount64(split) > 1 || hostStart === start + 1 || userEnd + 1 === passwordEnd) return null;
  if (hostEnd <= hostStart && scheme !== Scheme.File) return null;
  if (
    hostEnd < end &&
    (((lowBits(end) ^ lowBits(hostEnd + 1)) & (digits ^ ALL)) !== 0n || !isUsualPort(s.subarray(hostEnd + 1, end), scheme))
  )
    return null;
  const host = s.subarray(hostStart, hostEnd);
  if (endsInNumber(host) && dotted(host) < 0) return null;
  // By the halves of a byte. Those for which both have a bit in common may have to be escaped.
  const byLow = repeat(d, u8x16(41, 32, 33, 32, 32, 32, 32, 33, 32, 32, 32, 52, 54, 52, 38, 48)),
    byHigh = repeat(d, u8x16(32, 32, 1, 2, 0, 4, 8, 16, 32, 32, 32, 32, 32, 32, 32, 32));
  const half = (v: U8<W>): U8<W> => and(v, splat8(d, 15));
  let pathEnd = s.length,
    queryEnd = s.length;
  let afterSlash = 0n;
  for (let at = end; at < s.length; at += 64) {
    const plain = where(at, v => equalBits(and(shuffle(byLow, half(v)), shuffle(byHigh, half(as8(shr(as16(v), 4))))), splat8(d, 0)));
    if (plain !== lowBits(s.length - at)) return null;
    const hashes = equal(at, 35);
    if (hashes !== 0n) queryEnd = Math.min(queryEnd, at + ctz64(hashes));
    if (pathEnd < s.length) continue;
    const slashes = equal(at, 47),
      length = ctz64(hashes | equal(at, 63));
    const points = equal(at, 46) | (equal(at, 37) & ((equal(at, 50) >> 1n) | (1n << 63n)));
    if (((wrapU64(slashes << 1n) | afterSlash) & points & lowBits(length)) !== 0n) return null;
    afterSlash = slashes >> 63n;
    if (length < 64) pathEnd = at + length;
  }
  const url = new Url();
  const lacksSlash = end === s.length ? 1 : 0;
  url.href = lacksSlash === 1 ? text + "/" : text;
  url.scheme = scheme;
  url.hasHost = true;
  url.schemeEnd = start - 3;
  url.userEnd = userEnd;
  url.passwordEnd = passwordEnd;
  url.hostStart = hostStart;
  url.hostEnd = hostEnd;
  url.portEnd = url.pathStart = end;
  url.pathEnd = (pathEnd + lacksSlash) >>> 0;
  url.queryEnd = (queryEnd + lacksSlash) >>> 0;
  return url;
}
