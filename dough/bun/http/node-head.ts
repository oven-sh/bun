"use dough";
"use on demand";
// The requests to a server of node:http. What it accepts and how it complains is what Bun's src/http1/request has.
import {
  ABOVE_SPACE,
  ascii,
  lengthOfRequest,
  FROM_SPACE,
  Is,
  mayBecome,
  nextComma,
  skip,
  skipBlanks,
  skipLong,
  spells,
  startsWith,
  trimBlanks,
} from "./bytes.ts";
import { hasElement, METHODS, MOST_FIELDS, schemeAt } from "./request-head.ts";

/** The numbers are those of `HttpParserError` in _http_server. */
export const enum Bad {
  Nothing = 0,
  Chunks = 1,
  Length = 2,
  Encoding = 3,
  Request = 5,
  HeadTooLarge = 6,
  Version = 7,
  Eof = 8,
  Method = 9,
  Field = 10,
  NoLf = 11,
  ExtensionTooLarge = 12,
  Preface = 13,
  Closed = 14,
  TrailersTooLarge = 15,
  Unterminated = 16,
  LengthInTrailers = 17,
  Target = 18,
  EmptyLength = 19,
  HugeLength = 20,
  TwoLengths = 21,
  /** It is not all there. */
  Short = 22,
}

/** The numbers are those of `DISPATCH_*` in _http_server. */
export const enum Says {
  Close = 1,
  ConnectionUpgrade = 2,
  Upgrade = 4,
  Host = 8,
  Expect = 16,
  Continue = 32,
  Length = 64,
  Encoding = 128,
}

export const enum Framing {
  Length,
  Chunks,
  UntilEof,
  /** It is refused after it has been served. */
  Invalid,
}

export class Rules {
  /** Of the target, the names and the values. 0: there is no such limit. */
  mostBytes: u32 = 0;
  mostFields: u32 = 0;
  hasLenientValues = false;
  hasLenientEncoding = false;
}

const PREFACE = ascii("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n");
const PRI = ascii("PRI *");
const CONNECT = ascii("CONNECT ");
const VERSION_1_1 = ascii(" HTTP/1.1\r\n");
const VERSION_1_0 = ascii(" HTTP/1.0\r\n");
const CHUNKED = ascii("chunked");
const HOST = ascii("host");
const EXPECT = ascii("expect");
const CONTINUE = ascii("100-continue");
const UPGRADE = ascii("upgrade");
const CONNECTION = ascii("connection");
const PROXY_CONNECTION = ascii("proxy-connection");
const CLOSE = ascii("close");
export const CONTENT_LENGTH = ascii("content-length");
export const TRANSFER_ENCODING = ascii("transfer-encoding");
/** Each method with the space after it, the empty ones being no match for anything */
const NAMES = ascii(METHODS.join(" ") + " ");

function isInWord(bytes: Uint8Array, at: usize, from: usize, to: usize): boolean {
  if (at < from || at >= to || at >= bytes.length) return false;
  const c = bytes[at];
  return (c >= 48 && c <= 57) || ((c | 32) >= 97 && (c | 32) <= 122) || c === 95;
}

function expectsContinue(bytes: Uint8Array, from: usize, to: usize): boolean {
  for (let at = from; at + 12 <= to && at < bytes.length; at++) {
    if (spells(bytes, at, at + 12, CONTINUE) && !(at > 0 && isInWord(bytes, at - 1, from, to)) && !isInWord(bytes, at + 12, from, to))
      return true;
  }
  return false;
}

/** In `METHODS`, or -1. There is a space at the end of it. */
function methodAt(bytes: Uint8Array): Int<-1, 255> {
  let method: u8 = 0;
  let at: usize = 0;
  let agrees = true;
  for (let i = 0; i < NAMES.length; i++) {
    agrees &&= at < bytes.length && bytes[at] === NAMES[i];
    if (NAMES[i] !== 32) {
      if (at < bytes.length) at++;
      continue;
    }
    if (agrees) return method;
    method = (method + 1) & 255;
    at = 0;
    agrees = true;
  }
  return -1;
}

/** Where things are in the head of a request, which begins at 0. */
export class NodeHead implements Value {
  length: usize = 0;
  method: u8 = 0;
  methodEnd: usize = 0;
  targetEnd: usize = 0;
  says: u8 = 0;
  isAncient = false;
  /** With a target that is not a path */
  isTunnel = false;
  /** Its framing leaves no room for another request. */
  isLast = false;
  isEncoded = false;
  framing: Framing = Framing.Length;
  contentLength: int = 0;
  private lengthStart: usize = 0;
  private lengthEnd: usize = 0;
  private hasTwoLengths = false;
  private hasCodings = false;
  private isEncodingAfterLength = false;
  private isChunked = false;
  private hasMoreAfterChunked = false;
  private endsInChunked = false;

  /** Where the fields begin, or minus what is wrong. */
  private requestLine(bytes: Uint8Array, most: u32): Int<-255, 9007199254740991> {
    let end: usize = 0;
    while (end < bytes.length && ((bytes[end] >= 65 && bytes[end] <= 90) || bytes[end] === 45)) end++;
    if (end === 0) return -Bad.Method;
    if (end >= bytes.length) return -Bad.Short;
    if (bytes[end] !== 32) return bytes[end] === 13 || bytes[end] > 32 ? -Bad.Method : -Bad.Version;
    const start = end + 1;
    this.isTunnel = startsWith(bytes, 0, CONNECT);
    if (start >= bytes.length || bytes[start] !== 47) {
      const isLong = bytes.length - start >= 8;
      if (startsWith(bytes, 0, PRI))
        return startsWith(bytes, 0, PREFACE) ? -Bad.Preface : mayBecome(bytes, 0, PREFACE) ? -Bad.Short : -Bad.Request;
      if (!this.isTunnel && !isLong && skip(bytes, start, Is.AboveSpace) >= bytes.length) return -Bad.Short;
      if (!this.isTunnel && (!isLong || schemeAt(bytes, start) === 0)) return -Bad.Request;
    }
    const method = methodAt(bytes);
    if (method < 0) return -Bad.Method;
    const stop = skipLong(bytes, start, Is.Visible, ABOVE_SPACE);
    if (stop < bytes.length && bytes[stop] !== 32 && bytes[stop] !== 13 && bytes[stop] !== 10) return -Bad.Target;
    if (most !== 0 && stop - start > most) return -Bad.HeadTooLarge;
    this.method = method;
    this.methodEnd = end;
    this.targetEnd = stop;
    if (stop + 11 >= bytes.length)
      return mayBecome(bytes, stop, VERSION_1_1) || mayBecome(bytes, stop, VERSION_1_0) ? -Bad.Short : -Bad.Version;
    if (startsWith(bytes, stop, VERSION_1_1)) return stop + 11;
    this.isAncient = true;
    return startsWith(bytes, stop, VERSION_1_0) ? stop + 11 : -Bad.Version;
  }

  private noteLength(bytes: Uint8Array, from: usize, to: usize): void {
    if ((this.says & Says.Length) === 0) {
      this.says |= Says.Length;
      this.lengthStart = from;
      this.lengthEnd = to;
      return;
    }
    this.hasTwoLengths ||= to - from !== this.lengthEnd - this.lengthStart;
    for (let i = from, k = this.lengthStart; i < to && i < bytes.length && k < bytes.length; i++, k++)
      this.hasTwoLengths ||= bytes[i] !== bytes[k];
  }

  private noteEncoding(bytes: Uint8Array, from: usize, to: usize): void {
    this.isEncodingAfterLength ||= (this.says & Says.Length) !== 0;
    this.says |= Says.Encoding;
    this.hasMoreAfterChunked ||= this.isChunked;
    for (let at = from; from < to && at <= to;) {
      const end = nextComma(bytes, at, to);
      const start = skipBlanks(bytes, at, end);
      this.hasCodings = true;
      this.endsInChunked = spells(bytes, start, trimBlanks(bytes, start, end), CHUNKED);
      if (start < end) {
        this.hasMoreAfterChunked ||= this.isChunked;
        this.isChunked = this.endsInChunked;
      }
      this.hasMoreAfterChunked ||= this.isChunked && end < to;
      if (end >= bytes.length) return;
      at = end + 1;
    }
  }

  private noteConnection(bytes: Uint8Array, from: usize, to: usize): void {
    if (hasElement(bytes, from, to, CLOSE)) this.says |= Says.Close;
    if (hasElement(bytes, from, to, UPGRADE)) this.says |= Says.ConnectionUpgrade;
  }

  private note(bytes: Uint8Array, name: usize, colon: usize, from: usize, to: usize): void {
    switch (colon - name) {
      case 4:
        if (spells(bytes, name, colon, HOST)) this.says |= Says.Host;
        return;
      case 6:
        if (spells(bytes, name, colon, EXPECT)) this.says |= expectsContinue(bytes, from, to) ? Says.Expect | Says.Continue : Says.Expect;
        return;
      case 7:
        if (from < to && spells(bytes, name, colon, UPGRADE)) this.says |= Says.Upgrade;
        return;
      case 10:
        if (spells(bytes, name, colon, CONNECTION)) this.noteConnection(bytes, from, to);
        return;
      case 14:
        if (spells(bytes, name, colon, CONTENT_LENGTH)) this.noteLength(bytes, from, to);
        return;
      case 16:
        if (spells(bytes, name, colon, PROXY_CONNECTION)) this.noteConnection(bytes, from, to);
        return;
      case 17:
        if (spells(bytes, name, colon, TRANSFER_ENCODING)) this.noteEncoding(bytes, from, to);
        return;
      default:
        return;
    }
  }

  private decideEncoding(isLenient: boolean): Bad {
    if (!this.hasCodings && (!this.isEncodingAfterLength || isLenient)) return Bad.Nothing;
    const isChunked = isLenient ? this.endsInChunked : this.isChunked;
    if ((this.says & Says.Length) !== 0 || (this.hasMoreAfterChunked && !isLenient)) return Bad.Encoding;
    if (
      !isChunked &&
      (this.isTunnel || (this.says & (Says.Upgrade | Says.ConnectionUpgrade)) === (Says.Upgrade | Says.ConnectionUpgrade))
    ) {
      this.isLast = !this.isTunnel;
      return Bad.Nothing;
    }
    this.isEncoded = true;
    this.framing = isChunked ? Framing.Chunks : isLenient ? Framing.UntilEof : Framing.Invalid;
    return Bad.Nothing;
  }

  /** After `parse` */
  decideFraming(bytes: Uint8Array, rules: Rules): Bad {
    "use total";
    "use no alloc";
    if ((this.says & Says.Length) !== 0 && this.lengthStart === this.lengthEnd) return Bad.EmptyLength;
    if (this.hasTwoLengths) return Bad.TwoLengths;
    const bad = (this.says & Says.Encoding) === 0 ? Bad.Nothing : this.decideEncoding(rules.hasLenientEncoding);
    if (bad !== Bad.Nothing) return bad;
    this.contentLength = lengthOfRequest(bytes, this.lengthStart, this.lengthEnd);
    if (this.contentLength >= 0) return Bad.Nothing;
    for (let i = this.lengthStart; i < this.lengthEnd && i < bytes.length; i++) if (bytes[i] < 48 || bytes[i] > 57) return Bad.Length;
    return Bad.HugeLength;
  }

  /** 0, or what is wrong */
  parse(bytes: Uint8Array, rules: Rules): int {
    "use total";
    "use no alloc";
    const first = this.requestLine(bytes, rules.mostBytes);
    if (first < 0) return 0 - first;
    const most = rules.mostBytes === 0 ? 4294967296 : rules.mostBytes;
    const mostFields = rules.mostFields === 0 ? MOST_FIELDS : Math.min(rules.mostFields, MOST_FIELDS);
    const values = rules.hasLenientValues ? Is.Relaxed : Is.Content;
    let size: number = this.targetEnd - this.methodEnd - 1;
    if (size >= most) return Bad.HeadTooLarge;
    let at = Math.min(first, bytes.length);
    for (let count = 0; ; count++) {
      if (at + 1 >= bytes.length && (at >= bytes.length || bytes[at] === 13 || count === 0)) return Bad.Short;
      if (bytes[at] === 13 && at + 1 < bytes.length && bytes[at + 1] === 10) break;
      if (bytes[at] === 13 && count > 0) return Bad.Request;
      if (count >= mostFields) return Bad.HeadTooLarge;
      const colon = skip(bytes, at, Is.Token);
      size += colon - at;
      if (size >= most) return Bad.HeadTooLarge;
      if (colon >= bytes.length) return Bad.Short;
      if (colon === at || bytes[colon] !== 58) return Bad.Field;
      const end = skipLong(bytes, colon + 1, values, FROM_SPACE);
      if (end < bytes.length && bytes[end] !== 13) return Bad.Field;
      const from = skipBlanks(bytes, colon + 1, end);
      size += end - from;
      if (size >= most) return Bad.HeadTooLarge;
      if (end + 1 >= bytes.length) return Bad.Short;
      if (bytes[end + 1] !== 10) return Bad.NoLf;
      this.note(bytes, at, colon, from, trimBlanks(bytes, from, end));
      at = end + 2;
    }
    this.length = at + 2;
    return Bad.Nothing;
  }

  get fieldsStart(): usize {
    return this.targetEnd + 11;
  }
}

/** What is wrong with trailers that go on with a CR, and without an LF after it */
export function strayInTrailers(before: Uint8Array, isLenient: boolean): Bad {
  for (let at: usize = 0; at < before.length; ) {
    const colon = skip(before, at, Is.Token);
    if (colon === at || colon >= before.length || before[colon] !== 58) return Bad.Field;
    const end = skip(before, colon + 1, isLenient ? Is.Relaxed : Is.Content);
    if (end >= before.length) return skipBlanks(before, colon + 1, end) === end ? Bad.Unterminated : Bad.NoLf;
    if (end + 1 >= before.length || before[end] !== 13 || before[end + 1] !== 10) return Bad.Field;
    at = end + 2;
  }
  return Bad.Unterminated;
}

/** How many fields there are in a section of trailers, or 0 if one is malformed. `use` is given their bounds. */
export function scanTrailers(
  bytes: Uint8Array,
  isLenient: boolean,
  use: (name: usize, colon: usize, start: usize, end: usize) => void,
): int {
  let count = 0;
  for (let at: usize = 0; !(at + 1 < bytes.length && bytes[at] === 13 && bytes[at + 1] === 10); count++) {
    const colon = skip(bytes, at, Is.Token);
    if (colon === at || colon >= bytes.length || bytes[colon] !== 58) return 0;
    const end = skip(bytes, colon + 1, isLenient ? Is.Relaxed : Is.Content);
    if (end + 1 >= bytes.length || bytes[end] !== 13 || bytes[end + 1] !== 10) return 0;
    const start = skipBlanks(bytes, colon + 1, end);
    use(at, colon, start, trimBlanks(bytes, start, end));
    at = end + 2;
  }
  return count;
}
