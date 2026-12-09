"use dough";
"use on demand";
import { lowered } from "../net/ascii.ts";
import { hexValue } from "../net/address.ts";
import { ascii } from "./bytes.ts";

const enum In {
  /** What the field `Host` may have */
  Authority = 8,
}

const allowed = new Uint8Array(256);
for (let c = 33; c < 127; c++) {
  const text = String.fromCharCode(c);
  const isDigit = c >= 48 && c <= 57;
  if (isDigit || ((c | 32) >= 97 && (c | 32) <= 122) || "-._~%!$&'()*+,;=:[]".includes(text)) allowed[c] |= In.Authority;
}

function skip(s: string, from: int, kind: In): int {
  let i = from;
  while (i < s.length && s.charCodeAt(i) < 128 && (allowed[s.charCodeAt(i) & 255] & kind) !== 0) i++;
  return i;
}

export function isAuthority(text: string): boolean {
  return text !== "" && skip(text, 0, In.Authority) === text.length;
}

/** The target of a request, without scheme and authority. */
export function originForm(target: string): string {
  const start = lowered(target.slice(0, 8));
  const scheme = start === "https://" ? 8 : start.startsWith("http://") ? 7 : 0;
  if (scheme === 0) return target;
  const path = target.indexOf("/", scheme);
  const query = target.indexOf("?", scheme);
  return path >= 0 && (query < 0 || path < query) ? target.slice(path) : query >= 0 ? "/" + target.slice(query) : "/";
}

/** Of a URL as it is serialized */
export class Parts {
  readonly scheme: string;
  readonly user: string;
  readonly password: string;
  /** With the port, if it has one */
  readonly host: string;
  readonly hostname: string;
  readonly port: u16;
  /** With the query */
  readonly path: string;
  /** What a request asks for */
  readonly target: string;

  constructor(readonly href: string) {
    const colon = href.indexOf(":");
    const start = href.startsWith("//", colon + 1) ? colon + 3 : colon + 1;
    const hash = href.indexOf("#", start);
    const rest = href.slice(start, hash < 0 ? href.length : hash);
    const slash = start === colon + 1 ? 0 : rest.indexOf("/");
    const authority = slash < 0 ? rest : rest.slice(0, slash);
    const at = authority.lastIndexOf("@");
    const credentials = authority.slice(0, Math.max(at, 0));
    const split = credentials.indexOf(":");
    this.scheme = href.slice(0, Math.max(colon, 0));
    this.user = split < 0 ? credentials : credentials.slice(0, split);
    this.password = split < 0 ? "" : credentials.slice(split + 1);
    this.host = authority.slice(at + 1);
    const port = this.host.lastIndexOf(":");
    const hasPort = port > this.host.lastIndexOf("]");
    this.hostname = hasPort ? this.host.slice(0, port) : this.host;
    this.port = hasPort ? Number(this.host.slice(port + 1)) & 65535 : this.isSecure ? 443 : 80;
    this.path = slash < 0 ? "/" : rest.slice(slash);
    let first = 0;
    while (this.path.startsWith("//", first)) first++;
    this.target = this.path.slice(first);
  }

  get isSecure(): boolean {
    return this.scheme === "https" || this.scheme === "wss";
  }

  get isHttp(): boolean {
    return this.scheme === "http" || this.scheme === "https";
  }

  get bareHostname(): string {
    return this.hostname.startsWith("[") ? this.hostname.slice(1, -1) : this.hostname;
  }

  /** Without credentials and fragment */
  get shown(): string {
    return this.scheme + "://" + this.host + this.path;
  }

  hasOriginOf(other: Parts): boolean {
    return this.scheme === other.scheme && this.hostname === other.hostname && this.port === other.port;
  }
}

function firstOf(marks: string, text: string, from: int): int {
  let at = from;
  while (at < text.length && !marks.includes(text[at])) at++;
  return at;
}

function isLetter(c: int): boolean {
  return (c | 32) >= 97 && (c | 32) <= 122;
}

/** Of any text that may be meant for a URL: what starts with a word starts with a host. */
export class Outline {
  readonly scheme: string;
  readonly hasCredentials: boolean;
  readonly hostname: string;
  readonly port: string;
  readonly portStart: int;
  /** With the query */
  readonly target: string;

  constructor(text: string) {
    const first = text === "" ? 0 : text.charCodeAt(0), isWord = isLetter(first) || (first >= 48 && first <= 58) || first === 45 || first === 95;
    const mark = text.indexOf("://"), isAnyScheme = text.startsWith("//");
    this.scheme = isWord && mark >= 0 && mark < firstOf("/?%", text, 0) ? text.slice(0, mark) : "";
    const isScheme = isLetter(first) && this.scheme !== "" && this.scheme.split("").every(c => isLetter(c.charCodeAt(0)) || "0123456789+-.".includes(c));
    const ends = ["http", "https", "ws", "wss", "ftp", "file"].includes(lowered(this.scheme)) ? "/?#\\" : "/?#";
    const start = isAnyScheme ? 2 : isScheme ? mark + 3 : first === 64 ? 1 : 0;
    const end = isWord || isAnyScheme || first === 64 || first === 91 ? firstOf(ends, text, start) : 0;
    const at = isAnyScheme || isScheme ? text.slice(start, end).lastIndexOf("@") : -1, host = text.slice(start + at + 1, end);
    this.hasCredentials = at > 0 && !(at === 1 && text[start] === ":");
    const close = host.startsWith("[") ? host.indexOf("]") : 0, colon = close < 0 ? -1 : host.indexOf(":", close);
    this.hostname = host.startsWith("[") ? host.slice(0, close + 1) : host.slice(0, colon < 0 ? host.length : colon);
    this.port = colon < 0 ? "" : host.slice(colon + 1);
    this.portStart = end - this.port.length;
    let from = end;
    const to = firstOf("#", text, end);
    while (text.startsWith("//", from) && from + 1 < to) from++;
    this.target = text.startsWith("/", end) ? text.slice(from, to) : "/";
  }

  /** Or -1 */
  get portNumber(): int {
    const isSigned = this.port.startsWith("+") || this.port.startsWith("-"), digits = this.port.slice(isSigned ? 1 : 0);
    if (digits === "" || digits.startsWith("_") || digits.endsWith("_")) return -1;
    let n = 0;
    for (const c of digits.split("")) {
      if (c === "_") continue;
      if (c < "0" || c > "9" || n > 6553) return -1;
      n = (n * 10 + c.charCodeAt(0) - 48) & 0x1ffff;
    }
    return n > (this.port.startsWith("-") ? 0 : 65535) ? -1 : n;
  }
}

/** `%41` is `A`. Null if there is a `%` that does not go so. */
export function percentDecoded(text: string, isStrict: boolean): Uint8Array | null {
  const bytes = ascii(text);
  let length = 0;
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i], byte = c === 37 ? escapedAt(bytes, i) : -1;
    if (byte < 0 && isStrict && c === 37) return null;
    bytes[length++] = byte < 0 ? c : byte;
    if (byte >= 0) i += 2;
  }
  return bytes.slice(0, length);
}

/** The byte that is escaped at `at`, or -1. */
function escapedAt(bytes: Uint8Array, at: int): int {
  if (at + 2 >= bytes.length || bytes[at] !== 37) return -1;
  const high = hexValue(bytes[at + 1]);
  const low = hexValue(bytes[at + 2]);
  return high < 0 || low < 0 ? -1 : high * 16 + low;
}

const LEAST = [0, 128, 2048, 65536];
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

/** What is broken is replaced. */
export function looselyDecoded(bytes: Uint8Array): string {
  let text = "";
  let at = 0;
  for (let next = bytes.indexOf(37); next >= 0; next = bytes.indexOf(37, at)) {
    text += decoder.decode(bytes.subarray(at, next));
    const first = escapedAt(bytes, next);
    if (first < 0) {
      text += "%";
      at = next + 1;
      continue;
    }
    const more = first < 128 ? 0 : first < 192 ? -1 : first < 224 ? 1 : first < 240 ? 2 : first < 248 ? 3 : -1;
    let code = more > 0 ? first & (63 >> more) : more === 0 ? first : -1;
    at = next + 3;
    for (let i = 0; i < more && code >= 0; i++) {
      const byte = escapedAt(bytes, at);
      code = byte >= 128 && byte < 192 ? code * 64 + byte - 128 : -1;
      if (code >= 0) at += 3;
    }
    text += code >= 0 && code >= LEAST[more] && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : "\ufffd";
  }
  return text + decoder.decode(bytes.subarray(at));
}
