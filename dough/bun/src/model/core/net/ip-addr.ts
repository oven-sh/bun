"use on demand";
import { bytesOf32 } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { Formatter, formatted, reversed } from "../../../../rust/formatting.ts";
import { toDigit } from "../../../../rust/integers.ts";
import { Wide } from "../../../../rust/wide.ts";
import { ch, int, letters, u64 } from "dough";
import { indexOf, split } from "../../../ahead.ts";
import { ThrownAddrParseError } from "../../../common/records.ts";

export function equalsIpAddr(ipAddr: IpAddr, ipAddr2: IpAddr): boolean {
  switch (ipAddr.kind) {
    case IpAddrKind.V4:
      return ipAddr2.kind === IpAddrKind.V4 && ipAddr.value === ipAddr2.value;
    case IpAddrKind.V6:
      return ipAddr2.kind === IpAddrKind.V6 && ipAddr.value.equals(ipAddr2.value);
  }
}

export const enum IpAddrKind {
  V4,
  V6,
}
export type IpAddr = { readonly kind: IpAddrKind.V4; readonly value: Ipv4Addr } | { readonly kind: IpAddrKind.V6; readonly value: Wide };

type Ipv4Addr = u32;

export function ipAddrToCanonical(self: IpAddr): IpAddr {
  "use inline";
  if (self.kind === IpAddrKind.V6) {
    const it = self.value;
    if (it.shr(32).equals(new Wide(0xffffn, 0n))) return { kind: IpAddrKind.V4, value: int(it.low & 0xffffffffn) };
  }
  return self;
}

export function ipv4AddrFmt(self: Ipv4Addr, f: Formatter): true | null {
  "use inline";
  const [a, b, c, d]: Bytes = reversed(bytesOf32(self));
  f.add(`${a}.${b}.${c}.${d}`);
  return true;
}

export function ipv6AddrFmt(self: Wide, f: Formatter): true | null {
  if (self.shr(32).equals(new Wide(0xffffn, 0n))) {
    f.add(`::ffff:${formatted(f => ipv4AddrFmt(int(self.low & 0xffffffffn), f))}`);
    return true;
  }
  const group = (i: usize): u16 => int(self.shr(112 - 16 * i).low & 0xffffn);
  const zeros = (from: usize): usize => {
    let count = 0;
    for (let item = from; item < 8; item++) {
      if (group(item) !== 0) break;
      count++;
    }
    return count;
  };
  let best: usize | null = null;
  let top: usize | null = null;
  for (let item = 8 - 1; item >= 0; item--) {
    const key = zeros(item);
    if (top === null || orderOf(key, top) >= 0) {
      best = item;
      top = key;
    }
  }
  const i: usize | null = best !== null && zeros(best) > 1 ? best : null;
  const gap: [usize, usize] = i !== null ? [i, i + zeros(i)] : [8, 8];
  for (let i = 0; i < 8; i++) {
    if (i === gap[0]) {
      f.add("::");
    } else if (!(i >= gap[0] && i < gap[1])) {
      f.add(`${i === 0 || i === gap[1] ? "" : ":"}${group(i).toString(16)}`);
    }
  }
  return true;
}

function ipAddrNumber(text: Bytes, radix: u32, longest: usize): u32 | null {
  if (text.length === 0 || text.length > longest) return null;
  let sum: u32 | null = 0;
  for (const item of text) {
    if (sum === null) break;
    const soFar = sum;
    const f = (sum: u32, c: u8): u32 | null => {
      const digit = toDigit(c, radix);
      if (digit === null) return null;
      return ((Math.imul(sum, radix) >>> 0) + digit) >>> 0;
    };
    sum = f(soFar, item);
  }
  return sum;
}

function four(text: Bytes): u32 | null {
  let all: u32 = 0;
  let count: i32 = 0;
  const iterator = split(text, letters("."));
  for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
    const octet = ipAddrNumber(part, 10, 3);
    if (!(octet !== null && octet < 0x100 && (part.length === 1 || part[0] !== ch("0")))) return null;
    all = ((all << 8) | octet) >>> 0;
    count = (count + 1) | 0;
  }
  return count === 4 ? all : null;
}

/** The bits, and how many groups they are */
function groups(text: Bytes, mayEndWithFour: boolean): [Wide, u32] | null {
  let wide: Wide = new Wide(0n, 0n);
  let count: u32 = 0;
  let isOver: boolean = false;
  if (text.length === 0) return [new Wide(0n, 0n), 0];
  const iterator = split(text, letters(":"));
  for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
    if (isOver || count >= 8) return null;
    const group = ipAddrNumber(part, 16, 4);
    let lhs: Wide;
    let lhs2: u32;
    if (group !== null) {
      lhs = wide.shl(16).or(new Wide(u64(group), 0n));
      lhs2 = (count + 1) >>> 0;
    } else {
      isOver = true;
      const shl = wide.shl(32);
      const partFour = four(part);
      if (!(partFour !== null && mayEndWithFour)) return null;
      lhs = shl.or(new Wide(u64(partFour), 0n));
      lhs2 = (count + 2) >>> 0;
    }
    wide = lhs;
    count = lhs2;
  }
  return [wide, count];
}

export function six(text: Bytes): Wide | null {
  const gap = indexOf(text, letters("::"));
  if (gap === null) {
    const wide = groups(text, true);
    return wide !== null && wide[1] === 8 ? wide[0] : null;
  }
  const head = groups(text.subarray(0, gap), false);
  if (head === null) return null;
  const tail = groups(text.subarray(gap + 2), true);
  if (tail === null) return null;
  return (head[1] + tail[1]) >>> 0 < 8
    ? head[1] === 0
      ? tail[0]
      : head[0].shl((128 - (Math.imul(16, head[1]) >>> 0)) >>> 0).or(tail[0])
    : null;
}

export function ipAddrFromStr(text: string): IpAddr {
  const it = four(bytesOf(text));
  if (it !== null) return { kind: IpAddrKind.V4, value: it };
  const wide = six(bytesOf(text));
  if (wide === null) throw new ThrownAddrParseError(0);
  if (wide instanceof ThrownAddrParseError) throw wide;
  return { kind: IpAddrKind.V6, value: wide };
}
