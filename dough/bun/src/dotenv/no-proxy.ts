"use on demand";
import { Buf, bytesOf32, stripPrefix, stripSuffix } from "../../rust/buf.ts";
import { type Bytes, cut, isAsciiDigit, isSame, isText } from "../../rust/bytes.ts";
import { orNull } from "../../rust/core.ts";
import { reversed } from "../../rust/formatting.ts";
import { isSameInAnyCase } from "../../rust/highway.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { ch, int, letters } from "dough";
import { ThrownParseIntError, parseUnsigned, parseUnsigned_U8 } from "../bun-core/fmt.ts";
import { parseStrict, stripIpv6Brackets } from "../bun-core/ip-address.ts";
import { immutableCountChar, indexOfCharUsize, isNonEmptyField, splitAny } from "../bun-core/string/immutable.ts";
import { u16TryFromWide } from "../common/answers.ts";
import { type IpAddr, IpAddrKind, equalsIpAddr, ipAddrToCanonical } from "../model/core/net/ip-addr.ts";

function stripTrailingDot(host: Bytes): Bytes {
  return stripSuffix(host, ".") ?? host;
}

/**
 * A dotted-quad or IPv6 address, parsed the same way on every platform, with
 * `::ffff:a.b.c.d` folded into `a.b.c.d`. The resolver's
 * shorthand (`127.1`, `0x7f.1`) is not an address here: `fetch()` and
 * `WebSocket` hosts arrive normalized to the dotted quad, and a host the
 * other callers took from configuration is compared as written, like curl does.
 */
function parseIp(text: Bytes): IpAddr | null {
  const ipAddr = parseStrict(text);
  return ipAddr !== null ? ipAddrToCanonical(ipAddr) : null;
}

/** Splits `host[:port]`, where `host` may be a bracketed or bare IPv6 literal. */
function splitPort(entry: Bytes): [Bytes, Bytes | null] {
  if (entry.length > 0 && entry[0] === ch("[")) {
    const close = indexOfCharUsize(entry, ch("]"));
    if (close !== null) {
      const rest = cut(entry, close + 1);
      return [cut(entry, 1, close), stripPrefix(rest, ":")];
    }
    return [entry, null];
  }
  if (immutableCountChar(entry, ch(":")) === 1) {
    const colon = indexOfCharUsize(entry, ch(":"))!;
    return [cut(entry, 0, colon), cut(entry, colon + 1)];
  }
  return [entry, null];
}

/** A port or a prefix length: ASCII digits only (`parseUnsigned` alone would take `8_0`). */
function parseDigits(text: Bytes): u16 | null {
  if (text.length === 0 || !text.every(x => isAsciiDigit(x))) return null;
  return orNull(() => parseUnsigned<u16>(text, 10, u16TryFromWide), ThrownParseIntError);
}

/** A port or a prefix length: ASCII digits only (`parseUnsigned` alone would take `8_0`). */
function parseDigits_U8(text: Bytes): u8 | null {
  if (text.length === 0 || !text.every(x => isAsciiDigit(x))) return null;
  return orNull(() => parseUnsigned_U8(text, 10), ThrownParseIntError);
}

function cidrContains(entry: Bytes, slash: usize, host: IpAddr): boolean {
  const written = parseStrict(stripIpv6Brackets(cut(entry, 0, slash)));
  if (written === null) return false;
  const bits = parseDigits_U8(cut(entry, slash + 1));
  if (bits === null) return false;
  let bits2: u8 = bits;
  // `::ffff:10.0.0.0/104` is `10.0.0.0/8`.
  const network = ipAddrToCanonical(written);
  if (written.kind === IpAddrKind.V6 && network.kind === IpAddrKind.V4) {
    if (bits2 < 96) return false;
    const v4Bits = bits2 - 96;
    bits2 = v4Bits;
  }
  if (network.kind === IpAddrKind.V4 && host.kind === IpAddrKind.V4) {
    const n = network.value;
    const h = host.value;
    return prefixEq(reversed(bytesOf32(n)), reversed(bytesOf32(h)), bits2);
  }
  if (network.kind === IpAddrKind.V6 && host.kind === IpAddrKind.V6) {
    const n = network.value;
    const h = host.value;
    const all = pinned(new Buf());
    all.reserve(16);
    for (let i = 0; i < 16; i++) all.push(int(n.shr(120 - 8 * i).low & 255n));
    const all2 = all.bytes();
    const buf = pinned(new Buf());
    buf.reserve(16);
    for (let i = 0; i < 16; i++) buf.push(int(h.shr(120 - 8 * i).low & 255n));
    return prefixEq(all2, buf.bytes(), bits2);
  }
  return false;
}

function prefixEq(a: Bytes, b: Bytes, bits: u8): boolean {
  if (bits > a.length * 8) return false;
  const whole = Math.trunc(bits / 8);
  const rem = bits % 8;
  if (!isSame(cut(a, 0, whole), cut(b, 0, whole))) return false;
  return rem === 0 || (a[whole] ^ b[whole]) >> (8 - rem) === 0;
}

/**
 * Whether `hostname` (no port; an IPv6 literal may be bracketed) on `port`
 * is exempted from proxying by the `NO_PROXY` value `list`.
 */
export function matches(list: Bytes, hostname: Bytes, port: u16): boolean {
  const hostname2 = stripTrailingDot(stripIpv6Brackets(hostname));
  if (hostname2.length === 0) return false;
  const iterator = splitAny(list, letters(", \t\r\n"));
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!isNonEmptyField(next)) continue;
    all.push(next);
  }
  const entries = all.all();
  if (entries.length === 0) return false;
  const hostIp = parseIp(hostname2);
  for (const entry of entries) {
    if (isText(entry, "*")) return true;
    const slash = indexOfCharUsize(entry, ch("/"));
    if (slash !== null) {
      if (hostIp !== null && cidrContains(entry, slash, hostIp)) return true;
      continue;
    }
    const [entryHost, entryPort] = splitPort(entry);
    if (entryPort !== null) {
      const p = parseDigits(entryPort);
      if (!(p !== null && p === port)) continue;
    }
    const entryHost2 = stripPrefix(entryHost, "*.") ?? stripPrefix(entryHost, ".") ?? entryHost;
    const entryHost3 = stripTrailingDot(entryHost2);
    if (entryHost3.length === 0) continue;
    if (hostIp !== null) {
      const ip = parseIp(entryHost3);
      if (ip !== null && equalsIpAddr(ip, hostIp)) return true;
      continue;
    }
    if (hostname2.length === entryHost3.length) {
      if (isSameInAnyCase(hostname2, entryHost3, true)) return true;
    } else if (
      hostname2.length > entryHost3.length &&
      hostname2[hostname2.length - entryHost3.length - 1] === ch(".") &&
      isSameInAnyCase(cut(hostname2, hostname2.length - entryHost3.length), entryHost3, true)
    ) {
      return true;
    }
  }
  return false;
}
