"use dough";
import { ascii, decimal, FROM_SPACE, Is, lengthOfResponse, mayBecome, nextComma, skip, skipBlanks, skipLong, spells, startsWith, trimBlanks } from "./bytes.ts";

export const enum Flaw {
  None,
  Short,
  Malformed,
  BadLength,
  BadEncoding,
  TooLarge,
}

export const enum Coding {
  Unknown,
  Identity,
  Chunked,
  Gzip,
  Deflate,
  Brotli,
  Zstd,
}

const VERSION = ascii("HTTP/1.");
const CONNECTION = ascii("connection");
const TIMEOUT = ascii("timeout");
const CONTENT_ENCODING = ascii("content-encoding");
const CONTENT_LENGTH = ascii("content-length");
const LOCATION = ascii("location");
const TRANSFER_ENCODING = ascii("transfer-encoding");
const CLOSE = ascii("close");
const KEEP_ALIVE = ascii("keep-alive");
const IDENTITY = ascii("identity");
const CHUNKED = ascii("chunked");
const GZIP = ascii("gzip");
const X_GZIP = ascii("x-gzip");
const DEFLATE = ascii("deflate");
const BROTLI = ascii("br");
const ZSTD = ascii("zstd");

export function codingNamed(name: string): Coding {
  const bytes = ascii(name);
  return bytes.length === 0 ? Coding.Identity : codingOf(bytes, 0, bytes.length);
}

function codingOf(bytes: Uint8Array, from: usize, to: usize): Coding {
  if (spells(bytes, from, to, CHUNKED)) return Coding.Chunked;
  if (spells(bytes, from, to, GZIP) || spells(bytes, from, to, X_GZIP)) return Coding.Gzip;
  if (spells(bytes, from, to, DEFLATE)) return Coding.Deflate;
  if (spells(bytes, from, to, BROTLI)) return Coding.Brotli;
  if (spells(bytes, from, to, ZSTD)) return Coding.Zstd;
  return spells(bytes, from, to, IDENTITY) ? Coding.Identity : Coding.Unknown;
}

/** Where the next line begins, or minus the flaw. */
function afterLine(bytes: Uint8Array, at: usize): int {
  if (at >= bytes.length) return -Flaw.Short;
  if (bytes[at] === 10) return at + 1;
  if (bytes[at] !== 13) return -Flaw.Malformed;
  return at + 1 >= bytes.length ? -Flaw.Short : bytes[at + 1] === 10 ? at + 2 : -Flaw.Malformed;
}

function flawOf(result: int): Flaw {
  return result === -Flaw.Short ? Flaw.Short : Flaw.Malformed;
}

const enum List {
  Connection,
  KeepAlive,
  ContentEncoding,
  TransferEncoding,
}

/** Where things are in the head of a response, which begins at 0. Given more of it, it goes on where it has stopped. */
export class ResponseHead implements Value {
  mostFields: u16 = 1000;
  /** What values may consist of */
  content: u8 = Is.Content;
  length: usize = 0;
  status: Int<0, 999> = 0;
  isAncient = false;
  textStart: usize = 0;
  textEnd: usize = 0;
  fieldsStart: usize = 0;
  /** Of the last such field */
  locationStart: usize = 0;
  locationEnd: usize = 0;
  /** -1 if it does not say */
  contentLength: int = -1;
  hasOtherLength = false;
  hasTransferEncoding = false;
  isChunked = false;
  /** What has to be undone */
  coding: Coding = Coding.Identity;
  closes = false;
  keepsAlive = false;
  /** How many seconds the server keeps the connection, or -1 */
  patience: int = -1;
  private flaw: Flaw = Flaw.None;
  private isCodingFinal = false;
  private codeStart: usize = 9;
  private lineStart: usize = 0;
  private colon: usize = 0;
  private checked: usize = 0;
  private count: u16 = 0;

  private statusLine(bytes: Uint8Array): Flaw {
    if (bytes.length < 9) return startsWith(bytes, 0, VERSION) || mayBecome(bytes, 0, VERSION) ? Flaw.Short : Flaw.Malformed;
    if (!startsWith(bytes, 0, VERSION) || bytes[7] < 48 || bytes[7] > 57 || bytes[8] !== 32) return Flaw.Malformed;
    let code = this.codeStart;
    while (code < bytes.length && bytes[code] === 32) code++;
    this.codeStart = code;
    if (code + 3 >= bytes.length) return Flaw.Short;
    const status = decimal(bytes, code, code + 3);
    if (status < 100 || status > 999 || (bytes[code + 3] !== 32 && bytes[code + 3] !== 13 && bytes[code + 3] !== 10)) return Flaw.Malformed;
    const end = skipLong(bytes, Math.max(code, this.checked), Is.Content, FROM_SPACE);
    this.checked = end;
    const next = afterLine(bytes, end);
    if (next < 0) return flawOf(next);
    let text = code + 3;
    while (text < bytes.length && bytes[text] === 32) text++;
    this.status = status;
    this.isAncient = bytes[7] === 48;
    this.textStart = text;
    this.textEnd = end;
    this.fieldsStart = this.lineStart = this.checked = Math.min(next, bytes.length);
    return Flaw.None;
  }

  private element(list: List, bytes: Uint8Array, from: usize, to: usize): void {
    if (list === List.Connection) {
      this.closes ||= spells(bytes, from, to, CLOSE);
      this.keepsAlive ||= spells(bytes, from, to, KEEP_ALIVE);
      return;
    }
    if (list === List.KeepAlive) return this.parameter(bytes, from, to);
    const coding = codingOf(bytes, from, to);
    if (list === List.TransferEncoding) {
      if ((this.isChunked || coding === Coding.Unknown) && this.flaw === Flaw.None) this.flaw = Flaw.BadEncoding;
      this.isChunked = coding === Coding.Chunked;
    } else if (coding !== Coding.Identity) {
      this.coding = coding >= Coding.Gzip && !this.isCodingFinal ? coding : Coding.Identity;
      this.isCodingFinal = true;
    }
  }

  private parameter(bytes: Uint8Array, from: usize, to: usize): void {
    const name = Math.min(from + TIMEOUT.length, to), sign = skipBlanks(bytes, name, to);
    if (!spells(bytes, from, name, TIMEOUT) || sign >= to || sign >= bytes.length || bytes[sign] !== 61) return;
    const start = skipBlanks(bytes, sign + 1, to);
    let end = start;
    while (end < to && end < bytes.length && bytes[end] >= 48 && bytes[end] <= 57) end++;
    const seconds = end > start ? decimal(bytes, start, Math.min(end, start + 9)) : -1;
    if (seconds >= 0 && (this.patience < 0 || seconds < this.patience)) this.patience = seconds;
  }

  private elements(list: List, bytes: Uint8Array, from: usize, to: usize): void {
    for (let at = from; at < to; ) {
      const end = nextComma(bytes, at, to);
      const start = skipBlanks(bytes, at, end);
      if (start < end) this.element(list, bytes, start, trimBlanks(bytes, start, end));
      if (end >= bytes.length) return;
      at = end + 1;
    }
  }

  private note(bytes: Uint8Array, name: usize, colon: usize, from: usize, to: usize): void {
    if (spells(bytes, name, colon, CONNECTION)) return this.elements(List.Connection, bytes, from, to);
    if (spells(bytes, name, colon, KEEP_ALIVE)) return this.elements(List.KeepAlive, bytes, from, to);
    if (spells(bytes, name, colon, CONTENT_ENCODING)) return this.elements(List.ContentEncoding, bytes, from, to);
    if (spells(bytes, name, colon, TRANSFER_ENCODING)) {
      this.hasTransferEncoding = true;
      return this.elements(List.TransferEncoding, bytes, from, to);
    }
    if (spells(bytes, name, colon, LOCATION)) {
      this.locationStart = from;
      this.locationEnd = to;
    }
    if (!spells(bytes, name, colon, CONTENT_LENGTH)) return;
    const length = lengthOfResponse(bytes, from, to);
    if (length < 0 && this.flaw === Flaw.None) this.flaw = Flaw.BadLength;
    this.hasOtherLength ||= this.contentLength >= 0 && length !== this.contentLength;
    this.contentLength = length;
  }

  parse(bytes: Uint8Array): Flaw {
    "use total";
    "use no alloc";
    const flaw = this.status === 0 ? this.statusLine(bytes) : Flaw.None;
    if (flaw !== Flaw.None) return flaw;
    for (;;) {
      const at = this.lineStart;
      if (at >= bytes.length) return Flaw.Short;
      if (bytes[at] === 13 || bytes[at] === 10) break;
      if (this.count >= this.mostFields) return Flaw.TooLarge;
      if (this.colon === 0) {
        const colon = skip(bytes, this.checked, Is.Token);
        this.checked = colon;
        if (colon >= bytes.length) return Flaw.Short;
        if (colon === at || bytes[colon] !== 58) return Flaw.Malformed;
        this.colon = this.checked = colon + 1;
      }
      const end = skipLong(bytes, this.checked, this.content, FROM_SPACE);
      this.checked = end;
      const next = afterLine(bytes, end);
      if (next < 0) return flawOf(next);
      const from = skipBlanks(bytes, this.colon, end);
      this.note(bytes, at, Math.max(this.colon - 1, 0), from, trimBlanks(bytes, from, end));
      this.lineStart = this.checked = Math.min(next, bytes.length);
      this.colon = 0;
      this.count++;
    }
    const length = afterLine(bytes, this.lineStart);
    if (length < 0) return flawOf(length);
    this.length = Math.min(length, bytes.length);
    return this.flaw;
  }
}
