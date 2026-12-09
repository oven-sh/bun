"use dough";
import { brief, Descriptor, load16, load32, Path, store16, store32, sys } from "dough";
import { lowered } from "./ascii.ts";
import { readFileSync, statSync } from "node:fs";

export const enum Family {
  Unix = 1,
  V4 = 2,
  V6 = 10,
}

/** Of the text from `from` on. -1 if that is none. */
export function numberOf4(text: string, from: int): int {
  let all: int = 0, part: int = 0, digits = 0, dots = 0;
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 46 && digits > 0 && dots < 3) {
      all = (all * 256 + part) & 0xffffff;
      part = digits = 0;
      dots++;
    } else {
      if (c < 48 || c > 57 || (digits > 0 && part === 0)) return -1;
      part = part * 10 + c - 48;
      if (part > 255) return -1;
      digits = 1;
    }
  }
  return dots === 3 && digits > 0 ? all * 256 + part : -1;
}

/** The four bytes, or null. */
export function parse4(text: string): Uint8Array | null {
  const all = numberOf4(text, 0);
  return all < 0 ? null : new Uint8Array([(all >>> 24) & 255, (all >>> 16) & 255, (all >>> 8) & 255, all & 255]);
}

export function hexValue(c: int): Int<-1, 15> {
  if (c >= 48 && c <= 57) return c - 48;
  const lower = c | 32;
  return lower >= 97 && lower <= 102 ? lower - 87 : -1;
}

/** The sixteen bytes, or null. */
export function parse6(text: string): Uint8Array | null {
  const bytes = new Uint8Array(16);
  let at = text.startsWith("::") ? 2 : 0, end = 0, gap = at === 2 ? 0 : -1;
  while (at < text.length) {
    const begin = at;
    let n = 0;
    for (; at < text.length && at < begin + 4 && hexValue(text.charCodeAt(at)) >= 0; at++) n = (n * 16 + hexValue(text.charCodeAt(at))) & 0xffff;
    const four = at < text.length && text.charCodeAt(at) === 46 ? numberOf4(text, begin) : -1;
    if (at === begin || end + (four < 0 ? 2 : 4) > 16) return null;
    if (four >= 0) {
      bytes[end++] = (four >>> 24) & 255;
      bytes[end++] = (four >>> 16) & 255;
      n = four & 0xffff;
      at = text.length;
    }
    bytes[end++] = n >> 8;
    bytes[end++] = n & 255;
    if (at === text.length) break;
    if (text.charCodeAt(at++) !== 58 || at === text.length) return null;
    if (text.charCodeAt(at) !== 58) continue;
    if (gap >= 0) return null;
    gap = end;
    at++;
  }
  if (gap < 0 ? end !== 16 : end > 14) return null;
  if (gap < 0) return bytes;
  bytes.copyWithin(16 - (end - gap), gap, end);
  bytes.fill(0, gap, 16 - (end - gap));
  return bytes;
}

export function format6(bytes: Uint8Array): string {
  const all: int[] = [];
  for (let i = 0; i < 16; i += 2) all.push(bytes[i] * 256 + bytes[i + 1]);
  let start = -1;
  let longest = 1;
  for (let i = 0, run = 0; i < 8; i++) {
    run = all[i] === 0 ? run + 1 : 0;
    if (run <= longest) continue;
    longest = run;
    start = i + 1 - run;
  }
  if (start === 0 && (longest === 6 || (longest === 5 && all[5] === 65535))) return (longest === 6 ? "::" : "::ffff:") + bytes.subarray(12, 16).join(".");
  const hex = (part: int[]): string => part.map(n => n.toString(16)).join(":");
  return start < 0 ? hex(all) : hex(all.slice(0, start)) + "::" + hex(all.slice(start + longest));
}

function numberOfInterface(name: string): u32 {
  if (name === "lo") return 1;
  if (Number(name) >= 0 || name.includes("/")) return Number(name) >>> 0;
  try {
    return Number(readFileSync(`/sys/class/net/${name}/ifindex`, "utf8")) >>> 0;
  } catch {
    return 0;
  }
}

/** A `struct sockaddr`. */
export class Address {
  constructor(readonly bytes: Uint8Array) {}

  private static of(family: Family, size: int, port: u16): Address {
    const bytes = new Uint8Array(size);
    store16(bytes, 0, family);
    if (port !== 0) (bytes[2] = port >> 8), (bytes[3] = port);
    return new Address(bytes);
  }

  get isLoopback(): boolean {
    const ip = this.ip;
    return ip === "::1" || ip.startsWith("127.") || ip.startsWith("::ffff:127.");
  }

  /** Null if `text` is not a literal address. */
  static parse(text: string, port: u16): Address | null {
    const four = parse4(text);
    const zone = text.indexOf("%");
    const ip = four ?? parse6(zone < 0 ? text : text.slice(0, zone));
    if (ip === null) return null;
    const made = ip.length === 4 ? Address.of(Family.V4, 16, port) : Address.of(Family.V6, 28, port);
    made.bytes.set(ip, ip.length === 4 ? 4 : 8);
    if (zone >= 0) store32(made.bytes, 24, numberOfInterface(text.slice(zone + 1)));
    return made;
  }

  /** The number of the interface that it is at, or 0 */
  get zone(): u32 {
    return this.family === Family.V6 ? load32(this.bytes, 24) : 0;
  }

  /** Null if the path is too long. One that begins with a zero is not in the file system. */
  static unix(path: string): Address | null {
    const name = new TextEncoder().encode(path);
    if (name.length >= 108) return null;
    const made = Address.of(Family.Unix, name.length + (path.startsWith("\0") ? 2 : 3), 0);
    made.bytes.set(name, 2);
    return made;
  }

  static local(fd: Descriptor): Address | null {
    const bytes = new Uint8Array(112);
    return sys.localAddress(fd, bytes) < 0 ? null : new Address(bytes);
  }

  static remote(fd: Descriptor): Address | null {
    const bytes = new Uint8Array(112);
    return sys.remoteAddress(fd, bytes) < 0 ? null : new Address(bytes);
  }

  get family(): u16 {
    return load16(this.bytes, 0);
  }

  get port(): u16 {
    return this.bytes.length < 4 ? 0 : this.bytes[2] * 256 + this.bytes[3];
  }

  /** Empty if it has none. */
  get ip(): string {
    if (this.family === Family.V4) return brief(() => this.bytes.subarray(4, 8).join("."));
    return this.family === Family.V6 ? brief(() => format6(this.bytes.subarray(8, 24))) : "";
  }
}

/** Calls `use` with an address that reaches `path`, however long that is. */
export function atPath(path: string, use: (address: Address) => int): int {
  if (path.indexOf("\0") > 0) return -22;
  const direct = path === "" ? null : Address.unix(path);
  if (direct !== null) return use(direct);
  const slash = path.lastIndexOf("/");
  const parent = Path.of(path.slice(0, slash + 1));
  if (slash < 1 || parent === null) return path === "" ? -2 : -36;
  const opened = sys.open(-100, parent, 0o10200000, 0);
  if (typeof opened === "number") return -36;
  using directory = opened;
  const detour = Address.unix("/proc/self/fd/" + directory.number + path.slice(slash));
  return detour === null ? -36 : use(detour);
}

export class Watched {
  private seen: number = -1;

  constructor(private readonly path: string) {}

  /** Since the last time */
  hasChanged(): boolean {
    const before = this.seen;
    try {
      const now = statSync(this.path, { throwIfNoEntry: false });
      this.seen = now === undefined ? 0 : now.ctimeMs + now.size;
    } catch {
      this.seen = 0;
    }
    return this.seen !== before;
  }
}

let hosts: Map<string, Gc<string[]>> | null = null;
let fileOfHosts: Watched | null = null;

function readHosts(): Map<string, Gc<string[]>> {
  const all = new Map<string, Gc<string[]>>();
  let text = "";
  try {
    text = readFileSync("/etc/hosts", "utf8");
  } catch {
    return all;
  }
  for (const line of text.split("\n")) {
    const words = line.split("#")[0].replaceAll("\t", " ").replaceAll("\r", " ").split(" ").filter(w => w !== "");
    if (words.length < 2 || words[0].includes("%")) continue;
    for (const name of new Set<string>(words.slice(1).map(lowered))) {
      const known = all.get(name);
      if (known === undefined) all.set(name, [words[0]]);
      else known.push(words[0]);
    }
  }
  return all;
}

/** `127.0.0.1` for `127.1` and `0x7f000001`. Empty if it is nothing of the kind. */
function spelledOut(name: string): string {
  const parts = name.split(".");
  let all = 0;
  for (let i = 0; i < parts.length && parts.length <= 4; i++) {
    const part = parts[i];
    const base = part.startsWith("0x") ? 16 : part.startsWith("0") ? 8 : 10;
    const room = i + 1 < parts.length ? 256 : [4294967296, 16777216, 65536, 256][i];
    let n = 0;
    for (let k = base === 16 ? 2 : 0; k < part.length; k++) {
      const digit = hexValue(part.charCodeAt(k));
      if (digit < 0 || digit >= base || n >= room) return "";
      n = n * base + digit;
    }
    if (part === "" || n >= room) return "";
    all = all * room + n;
  }
  return parts.length > 4 ? "" : [all >>> 24, (all >>> 16) & 255, (all >>> 8) & 255, all & 255].join(".");
}

/** Whether a resolver could know it */
export function isHostName(name: string): boolean {
  return !name.includes("..") && ![" ", ":", "[", "]"].some(c => name.includes(c));
}

export function isWellFormed(host: string): boolean {
  if (Address.parse(host, 0) !== null) return true;
  const name = host.endsWith(".") ? host.slice(0, -1) : host;
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    if (c < 128 && !((c | 32) >= 97 && (c | 32) <= 122) && !(c >= 45 && c <= 57) && c !== 95 && c !== 42) return false;
  }
  return name.length <= 253 && name.split(".").every(label => label.length > 0 && label.length < 64);
}

/** `127.1` counts too. */
export function literalAddress(text: string, port: u16): Address | null {
  return Address.parse(text, port) ?? Address.parse(spelledOut(text), port);
}

export function isLocalhost(host: string): boolean {
  const name = lowered(host.endsWith(".") ? host.slice(0, -1) : host);
  return name === "localhost" || name.endsWith(".localhost");
}

/** What can be known without asking anybody. IPv6 comes first. */
export function lookUp(host: string, port: u16): Address[] {
  if (host.length > 1024) return [];
  const name = lowered(host.startsWith("[") && host.endsWith("]") && host.includes(":") ? host.slice(1, -1) : host);
  const literal = literalAddress(name, port);
  if (literal !== null) return [literal];
  if ((fileOfHosts ??= new Watched("/etc/hosts")).hasChanged()) hosts = null;
  hosts ??= readHosts();
  const all: Address[] = [];
  for (const ip of hosts.get(name)?.slice() ?? (isLocalhost(name) ? ["::1", "127.0.0.1"] : [])) {
    const address = Address.parse(ip, port);
    if (address !== null) all.push(address);
  }
  return all.filter(a => a.family === Family.V6).concat(all.filter(a => a.family === Family.V4));
}
