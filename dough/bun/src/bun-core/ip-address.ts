"use on demand";
import { zeros } from "../../rust/buf.ts";
import { type Bytes, isAsciiAlphanumeric } from "../../rust/bytes.ts";
import { swapped32 } from "../../rust/rare.ts";
import { Wide } from "../../rust/wide.ts";
import { ch, letters, load32 } from "dough";
import { indexOfAny, indexOfCharUsize, splitOnceChar } from "./string/immutable.ts";
import { zStrNulTerminate } from "./util.ts";
import { parseAscii, parseAscii_Ipv6Addr } from "../model/core/fmt.ts";
import { aton } from "../model/core/ip-address/sys.ts";
import { type IpAddr, IpAddrKind } from "../model/core/net/ip-addr.ts";

/** Whether `input` is an IP literal: `net.isIP` without a `%zone`. */
export function isIpAddress(input: Bytes): boolean {
  return parseStrict(input) !== null;
}

/** A strict parse, never a `contains(':')` heuristic — that mis-bracketed Windows paths like `C:/Windows/Temp/…` as `unix://[C:/…]`. */
export function isIpv6Address(input: Bytes): boolean {
  return parseStrictV6(input) !== null;
}

/** A dotted quad or an IPv6 address and nothing else, the same on every platform: no `10`, `127.1`, `0x7f000001`, zero-padded octets or trailing `/bits`. */
export function parseStrict(input: Bytes): IpAddr | null {
  "use noinline";
  // The longest literal is "ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255", so a longer host is never scanned.
  if (input.length > 45) return null;
  return parseAscii(input);
}

/** The IPv6 half of `parseStrict`, for a caller that has no use for a dotted quad. */
function parseStrictV6(input: Bytes): Wide | null {
  "use inline";
  if (input.length > 45) return null;
  return parseAscii_Ipv6Addr(input);
}

/** An IPv6 address with a zone id: `fe80::1%eth0` is the address `fe80::1` and the zone `eth0`. The split is at the first `%`, and the address is in the strict form of `parseStrict`. The zone names an interface of this machine: it is not part of the address, and it is not checked here. */
function parseZonedIpv6(input: Bytes): [Wide, Bytes] | null {
  const parts = splitOnceChar(input, ch("%"));
  if (parts === null) return null;
  const [address, zone] = parts;
  const strictV6 = parseStrictV6(address);
  if (strictV6 === null) return null;
  return [strictV6, zone];
}

/** An IPv6 host with a zone id. Node.js's `net.isIP` takes the zone only when it is one or more of letters, digits, `-`, `.` and `:`. */
function parseZonedIpv6Host(host: Bytes): Wide | null {
  const zonedIpv6 = parseZonedIpv6(host);
  if (zonedIpv6 === null) return null;
  const [address, zone] = zonedIpv6;
  const isZoneId = zone.length !== 0 && zone.every(x => isAsciiAlphanumeric(x) || x === 45 || x === 46 || x === 58);
  return isZoneId ? address : null;
}

/** Whether Node.js's `net.isIP` takes `host`: `isIpAddress`, or `parseZonedIpv6Host`. The TLS name check matches such a host on the IP SANs of the certificate, and RFC 6066 takes no such host as SNI. */
export function isIpHost(host: Bytes): boolean {
  "use inline";
  return isIpAddress(host) || parseZonedIpv6Host(host) !== null;
}

/** Parses what the platform resolver treats as a numeric host: dotted-quad, IPv6 (an optional `%zone` is stripped, not validated), and the `inet_aton` shorthand `getaddrinfo` accepts but `isIpAddress` rejects (`127.1`, `2130706433`, `0x7f000001`, `0177.0.0.1`). The Windows resolver reads no shorthand. */
export function toIpAddress(input: Bytes): IpAddr | null {
  // A `%zone` suffix belongs to a numeric v6 host; resolving the zone is the caller's business.
  const head = indexOfCharUsize(input, ch("%")) ?? input.length;
  const v = parseStrictV6(input.subarray(0, head));
  if (v !== null) return { kind: IpAddrKind.V6, value: v };
  const buf = zeros(512);
  if (input.length === 0 || input.length >= 0x200) return null;
  buf.set(input);
  const inputZ = zStrNulTerminate(buf, input.length);
  const v2 = zeros(4);
  // `inet_aton` stops at whitespace or a NUL and reads what comes before.
  return aton(inputZ, v2) && indexOfAny(input, letters(" \t\n\r\u000b\f\u0000")) === null
    ? { kind: IpAddrKind.V4, value: swapped32(load32(v2, 0)) }
    : null;
}

/**
 * A host as URLs and `host:port` strings write it keeps an IPv6 literal's
 * brackets; resolvers, certificates and SNI name the bare address.
 * `[::1]` -> `::1` (a `%zone` stays). Anything else in brackets, such as
 * `[example.com]`, passes through verbatim, as in Node.
 */
export function stripIpv6Brackets(host: Bytes): Bytes {
  if (host.length >= 2 && host[0] === ch("[") && host[host.length - 1] === ch("]")) {
    const inner = host.subarray(1, host.length - 1);
    const ipAddress = toIpAddress(inner);
    if (ipAddress !== null && ipAddress.kind === IpAddrKind.V6) return inner;
  }
  return host;
}
