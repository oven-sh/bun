"use dough";
"use on demand";
import { ABOVE_SPACE, ascii, FROM_SPACE, Is, is, lengthOfRequest, mayBecome, nextComma, skip, skipBlanks, skipLong, spells, startsWith, trimBlanks } from "./bytes.ts";

/** What is wrong with a request, or that it is not all there. */
export const enum Fault {
  None,
  Short,
  BadRequest,
  HeadTooLarge,
  BadVersion,
  ExtensionTooLarge,
}

export const MOST_FIELDS = 198;
/** In bytes, where nothing else is said */
export const heads: { most: Int<1, 9007199254740991> } = { most: 16384 };
export const METHODS = (
  "GET HEAD POST PUT DELETE PATCH OPTIONS CONNECT TRACE ACL BIND CHECKOUT COPY LINK LOCK M-SEARCH MERGE MKACTIVITY MKADDRESSBOOK MKCALENDAR MKCOL MOVE NOTIFY " +
  "PROPFIND PROPPATCH PURGE QUERY REBIND REPORT SEARCH SOURCE SUBSCRIBE UNBIND UNLINK UNLOCK UNSUBSCRIBE"
).split(" ");

export const enum Method {
  Unknown = -1,
  Get,
  Head,
  Post,
  Put,
  Delete,
  Patch,
  Options,
  Connect,
  Trace,
  /** Some token that is not in `METHODS` */
  Other = 255,
}

const PREFACE = ascii("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n");
const HTTPS = ascii("https://");
const HTTP = ascii("http://");
const PRI = ascii("PRI *");
const CONNECT = ascii("CONNECT ");
const VERSION_1_1 = ascii(" HTTP/1.1\r\n");
const VERSION_1_0 = ascii(" HTTP/1.0\r\n");
const CHUNKED = ascii("chunked");
const HOST = ascii("host");
const RANGE = ascii("range");
const IF = ascii("if-");
const EXPECT = ascii("expect");
const CONTINUE = ascii("100-continue");
const UPGRADE = ascii("upgrade");
const CONNECTION = ascii("connection");
const CLOSE = ascii("close");
const CONTENT_LENGTH = ascii("content-length");
const TRANSFER_ENCODING = ascii("transfer-encoding");
const METHOD_BYTES = METHODS.map(ascii);

export function hasElement(bytes: Uint8Array, from: usize, to: usize, wanted: Uint8Array): boolean {
  for (let at = from; at <= to; ) {
    const end = nextComma(bytes, at, to);
    const start = skipBlanks(bytes, at, end);
    for (let i = at; i < end && i < bytes.length; i++) if (!is(bytes[i], Is.Content)) return false;
    if (spells(bytes, start, trimBlanks(bytes, start, end), wanted)) return true;
    if (end >= to || end >= bytes.length) return false;
    at = end + 1;
  }
  return false;
}

/** The length of `http://` or `https://`, or 0. */
export function schemeAt(bytes: Uint8Array, at: usize): Int<0, 8> {
  if (at + 8 <= bytes.length && spells(bytes, at, at + 8, HTTPS)) return 8;
  return at + 7 <= bytes.length && spells(bytes, at, at + 7, HTTP) ? 7 : 0;
}

/** Where things are in the head of a request, which begins at 0. */
export class RequestHead implements Value {
  length: usize = 0;
  methodEnd: usize = 0;
  targetEnd: usize = 0;
  /** The target is an asterisk, and may be. */
  isAboutAll = false;
  /** It is known to be a number. */
  takesAnyLength = false;
  hostStart: usize = 0;
  /** 0 if there is no such field. */
  hostEnd: usize = 0;
  isAncient = false;
  isTunnel = false;
  closes = false;
  isChunked = false;
  hasUpgrade = false;
  expectsContinue = false;
  /** There is a field like `If-Match` or `Range`. */
  isConditional = false;
  contentLength: int = 0;
  private lengthStart: usize = 0;
  private lengthEnd: usize = 0;
  private hasBadLength = false;
  private hasEncoding = false;
  private codings: u8 = 0;
  private sawExpect = false;
  private hasOtherHost = false;

  /** Where the fields begin, or minus the fault. */
  private requestLine(bytes: Uint8Array): int {
    const end = skip(bytes, 0, Is.Method);
    if (end === 0) return -Fault.BadRequest;
    if (end >= bytes.length) return -Fault.Short;
    if (bytes[end] !== 32) return bytes[end] === 13 || bytes[end] > 32 ? -Fault.BadRequest : -Fault.BadVersion;
    const start = end + 1;
    const stop = skipLong(bytes, start, Is.AboveSpace, ABOVE_SPACE);
    this.isTunnel = end === 7 && startsWith(bytes, 0, CONNECT);
    if (!this.isTunnel && !this.isAboutAll && (start >= bytes.length || bytes[start] !== 47)) {
      const isLong = bytes.length - start >= 8;
      if (startsWith(bytes, 0, PRI)) return bytes.length < PREFACE.length && mayBecome(bytes, 0, PREFACE) ? -Fault.Short : -Fault.BadRequest;
      if (!isLong && stop >= bytes.length) return -Fault.Short;
      if (!isLong || schemeAt(bytes, start) === 0) return -Fault.BadRequest;
    }
    this.methodEnd = end;
    this.targetEnd = stop;
    if (stop + 11 >= bytes.length) return mayBecome(bytes, stop, VERSION_1_1) || mayBecome(bytes, stop, VERSION_1_0) ? -Fault.Short : -Fault.BadVersion;
    if (startsWith(bytes, stop, VERSION_1_1)) return stop + 11;
    this.isAncient = true;
    return startsWith(bytes, stop, VERSION_1_0) ? stop + 11 : -Fault.BadVersion;
  }

  private noteLength(bytes: Uint8Array, from: usize, to: usize): void {
    if (this.lengthEnd === 0) {
      this.lengthStart = from;
      this.lengthEnd = to;
      this.hasBadLength = from === to;
      return;
    }
    this.hasBadLength ||= to - from !== this.lengthEnd - this.lengthStart;
    for (let i = from, k = this.lengthStart; i < to && i < bytes.length && k < bytes.length; i++, k++) this.hasBadLength ||= bytes[i] !== bytes[k];
  }

  private noteEncoding(bytes: Uint8Array, from: usize, to: usize): void {
    if (this.isChunked) this.codings = 2;
    this.hasEncoding = true;
    for (let at = from; at < to; ) {
      const end = nextComma(bytes, at, to);
      const start = skipBlanks(bytes, at, end);
      if (start < end) {
        this.codings = this.codings === 0 ? 1 : 2;
        this.isChunked = spells(bytes, start, trimBlanks(bytes, start, end), CHUNKED);
      }
      if (this.isChunked && end < to) this.codings = 2;
      if (end >= bytes.length) return;
      at = end + 1;
    }
  }

  private note(bytes: Uint8Array, name: usize, colon: usize, from: usize, to: usize): void {
    switch (colon - name) {
      case 4:
        if (!spells(bytes, name, colon, HOST)) return;
        this.hasOtherHost = this.hostEnd !== 0;
        this.hostStart = from;
        this.hostEnd = to;
        return;
      case 5:
        this.isConditional ||= spells(bytes, name, colon, RANGE);
        return;
      case 6:
        if (this.sawExpect || !spells(bytes, name, colon, EXPECT)) return;
        this.sawExpect = true;
        this.expectsContinue = !this.isAncient && spells(bytes, from, to, CONTINUE);
        return;
      case 7:
        this.hasUpgrade ||= spells(bytes, name, colon, UPGRADE);
        return;
      case 8:
      case 13:
      case 19:
        this.isConditional ||= spells(bytes, name, Math.min(name + 3, bytes.length), IF);
        return;
      case 10:
        this.closes ||= spells(bytes, name, colon, CONNECTION) && hasElement(bytes, from, to, CLOSE);
        return;
      case 14:
        if (spells(bytes, name, colon, CONTENT_LENGTH)) this.noteLength(bytes, from, to);
        return;
      case 17:
        if (spells(bytes, name, colon, TRANSFER_ENCODING)) this.noteEncoding(bytes, from, to);
        else this.isConditional ||= spells(bytes, name, Math.min(name + 3, bytes.length), IF);
        return;
      default:
        return;
    }
  }

  private framing(bytes: Uint8Array): Fault {
    this.closes ||= this.isAncient;
    if (this.hasBadLength || this.hasOtherHost || (this.hostEnd === 0 && !this.isAncient)) return Fault.BadRequest;
    if (this.hasEncoding && (this.lengthEnd !== 0 || this.isAncient || this.codings !== 1 || !this.isChunked)) return Fault.BadRequest;
    this.contentLength = lengthOfRequest(bytes, this.lengthStart, this.lengthEnd);
    if (this.contentLength < 0 && this.takesAnyLength) this.contentLength = Number.MAX_SAFE_INTEGER;
    return this.contentLength < 0 ? Fault.BadRequest : Fault.None;
  }

  parse(bytes: Uint8Array, most: usize): Fault {
    "use total";
    "use no alloc";
    const first = this.requestLine(bytes);
    if (first < 0) return first === -Fault.Short ? Fault.Short : first === -Fault.BadVersion ? Fault.BadVersion : Fault.BadRequest;
    let at = Math.min(first, bytes.length);
    for (let count = 0; ; count++) {
      if (at + 1 >= bytes.length && (at >= bytes.length || bytes[at] === 13 || count === 0)) return Fault.Short;
      if (bytes[at] === 13 && at + 1 < bytes.length && bytes[at + 1] === 10) break;
      if (count >= MOST_FIELDS) return bytes[at] === 13 ? Fault.BadRequest : Fault.HeadTooLarge;
      const colon = skip(bytes, at, Is.Token);
      if (colon >= bytes.length) return Fault.Short;
      if (colon === at || bytes[colon] !== 58) return Fault.BadRequest;
      const end = skipLong(bytes, colon + 1, Is.ContentOrDelete, FROM_SPACE);
      if (end < bytes.length && bytes[end] !== 13) return Fault.BadRequest;
      if (end + 1 >= bytes.length) return Fault.Short;
      if (bytes[end + 1] !== 10) return Fault.BadRequest;
      const from = skipBlanks(bytes, colon + 1, end);
      this.note(bytes, at, colon, from, trimBlanks(bytes, from, end));
      at = end + 2;
    }
    this.length = at + 2;
    return this.length > most ? Fault.HeadTooLarge : this.framing(bytes);
  }

  get fieldsStart(): usize {
    return this.targetEnd + 11;
  }

  /** The target without scheme, authority and query. */
  path(bytes: Uint8Array): View<Uint8Array> {
    const target = bytes.subarray(this.methodEnd + 1, this.targetEnd);
    const query = target.indexOf(63);
    const path = query < 0 ? target : target.subarray(0, query);
    const scheme = path.length > 0 && path[0] === 47 ? 0 : schemeAt(path, 0);
    if (scheme === 0) return path;
    const slash = path.indexOf(47, scheme);
    return slash < 0 ? path.subarray(scheme - 1, scheme) : path.subarray(slash);
  }

  method(bytes: Uint8Array): Method | int {
    for (let i = 0; i < METHOD_BYTES.length; i++) if (METHOD_BYTES[i].length === this.methodEnd && startsWith(bytes, 0, METHOD_BYTES[i])) return i;
    return Method.Unknown;
  }
}

export function isToken(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c > 255 || !is(c, Is.Token)) return false;
  }
  return text.length > 0;
}
