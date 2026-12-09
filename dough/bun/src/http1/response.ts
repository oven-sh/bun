"use on demand";
import { Buf, trimAsciiEnd, trimAsciiStart } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isAsciiDigit, isSame, isText, startsWith } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { pinned } from "../../rust/vec.ts";
import { ch } from "dough";
import { handleOom2 } from "../bun-core/global.ts";
import { StringPointer } from "../bun-core/util.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { Headers } from "../http-types/etag.ts";
import { HeaderEntry } from "../http-types/mime-type.ts";
import { CONTENT, TOKEN } from "./byte-sets.ts";
import { Http1ErrorError, ThrownHttp1ErrorError } from "./error.ts";
import { byteSetPrefixLen } from "../model/highway.ts";

/** The status and header fields of a response. */
export class Response implements Value {
  constructor(
    public minorVersion: u8,
    public statusCode: u32,
    /** From a `ResponseParser`, `buf` is the head as it was received. */
    readonly headers: Inline<Pinned<Headers>>,
    /** In `headers.buf`. */
    public statusText: StringPointer,
  ) {}

  moved(): Response {
    return new Response(this.minorVersion, this.statusCode, this.headers.moved(), this.statusText);
  }

  become(this: Pinned<Response>, other: Response): void {
    this.minorVersion = other.minorVersion;
    this.statusCode = other.statusCode;
    this.headers.become(other.headers);
    this.statusText = other.statusText;
  }

  static default(): Pinned<Response> {
    "use inline";
    return new Response(/* minorVersion */ 0, /* statusCode */ 0, Headers.default().moved(), /* statusText */ StringPointer.default());
  }

  /** For HTTP/2 and HTTP/3, which have no status line. */
  static fromFields(statusCode: u32, headers: Pinned<Headers>): Pinned<Response> {
    "use inline";
    return new Response(/* minorVersion */ 1, statusCode, headers.moved(), /* statusText */ StringPointer.default());
  }

  getStatusText(this: Pinned<Response>): Bytes {
    "use inline";
    return this.headers.asStr(this.statusText);
  }
}

export class HeadOptions implements Value {
  constructor(
    /** Of one head, from the status line to the empty line. */
    readonly maxLen: u32,
    readonly maxHeaders: usize,
    /** Of all interim responses together. */
    readonly maxInterimLen: usize,
    /** To leave after the head in `headers.buf`. */
    readonly spareCapacity: usize,
  ) {}
}

/** Parses a response head (RFC 9112 §4, §5) read by read. */
export class ResponseParser implements Value {
  constructor(
    /** What earlier reads brought of the current head. */
    readonly received: Inline<Pinned<Buf>>,
    readonly lines: Inline<Pinned<Lines>>,
    public openRun: Run | null,
    public interimLen: usize,
  ) {}

  moved(): ResponseParser {
    return new ResponseParser(this.received.moved(), this.lines.moved(), this.openRun, this.interimLen);
  }

  become(this: Pinned<ResponseParser>, other: ResponseParser): void {
    this.received.become(other.received);
    this.lines.become(other.lines);
    this.openRun = other.openRun;
    this.interimLen = other.interimLen;
  }

  static default(): Pinned<ResponseParser> {
    "use inline";
    return new ResponseParser(/* received */ new Buf(), Lines.default().moved(), /* openRun */ null, /* interimLen */ 0);
  }

  /** Once a head other than 100 and 102 to 199 is complete, returns it and the rest of `data`. */
  feed(this: Pinned<ResponseParser>, data: Bytes, options: HeadOptions): [Pinned<Response>, Bytes] | null {
    "use inline";
    for (;;) {
      if (this.interimLen > options.maxInterimLen) throw new ThrownHttp1ErrorError(Http1ErrorError.HeadTooLong);
      const earlier = this.received.length;
      const room = Math.max(options.maxLen - earlier, 0);
      const window = room <= data.length ? data.subarray(0, room) : data;
      let head: Bytes;
      if (earlier === 0) {
        head = window;
      } else {
        this.received.add(window);
        head = this.received.bytes();
      }
      const run = this.openRun;
      this.openRun = null as Run | null;
      let parsed: usize | ThrownResponseStop;
      if (run !== null && runCovers(run, window)) {
        parsed = new ThrownResponseStop({ kind: StopKind.Short, value: run });
      } else {
        try {
          parsed = this.lines.parse(head, options.maxHeaders);
        } catch (e) {
          if (!(e instanceof ThrownResponseStop)) throw e;
          parsed = e;
        }
      }
      if (parsed instanceof ThrownResponseStop) {
        const stop = parsed.error;
        if (earlier === 0) this.received.add(window);
        switch (stop.kind) {
          case StopKind.Malformed:
            throw new ThrownHttp1ErrorError(Http1ErrorError.MalformedHead);
          case StopKind.TooManyHeaders:
            throw new ThrownHttp1ErrorError(Http1ErrorError.HeadTooLong);
          case StopKind.Short:
            if (window.length < data.length) throw new ThrownHttp1ErrorError(Http1ErrorError.HeadTooLong);
            this.openRun = stop.value;
            return null;
        }
        unreachable();
      }
      const from = Math.max(parsed - earlier, 0);
      data = from <= data.length ? data.subarray(from) : NOTHING;
      if (!(this.lines.response.statusCode === 100 || (this.lines.response.statusCode >= 102 && this.lines.response.statusCode <= 199))) {
        const buf = pinned(new Buf(parsed + options.spareCapacity));
        buf.add(parsed <= head.length ? head.subarray(0, parsed) : head);
        const old = pinned(this.moved());
        this.become(ResponseParser.default());
        const response = old.lines.response;
        response.headers.buf.become(buf);
        return [response, data];
      }
      this.interimLen += parsed;
      this.received.length = 0;
      this.lines.clear();
    }
  }

  /** How much of the current head has arrived. A malformed one stays current. */
  receivedLen(this: Pinned<ResponseParser>): usize {
    return this.received.length;
  }
}

const enum StopKind {
  Malformed,
  TooManyHeaders,
  Short,
}
type Stop =
  | { readonly kind: StopKind.Malformed }
  | { readonly kind: StopKind.TooManyHeaders }
  | { readonly kind: StopKind.Short; readonly value: Run | null };

/** What an incomplete line ends in. The line is not parsed again while more of it arrives. */
const enum Run {
  Spaces,
  Token,
  Content,
}

function runCovers(self: Run, bytes: Bytes): boolean {
  switch (self) {
    case Run.Spaces:
      return skipSpaces(bytes).length === 0;
    case Run.Token:
      return byteSetPrefixLen(TOKEN, bytes) === bytes.length;
    default:
      return byteSetPrefixLen(CONTENT, bytes) === bytes.length;
  }
}

/** The complete lines of a head. */
class Lines implements Value {
  constructor(
    readonly response: Inline<Pinned<Response>>,
    public len: usize,
  ) {}

  moved(): Lines {
    return new Lines(this.response.moved(), this.len);
  }

  become(this: Pinned<Lines>, other: Lines): void {
    this.response.become(other.response);
    this.len = other.len;
  }

  static default(): Pinned<Lines> {
    "use inline";
    return new Lines(Response.default().moved(), 0);
  }

  clear(this: Pinned<Lines>): void {
    "use inline";
    this.response.headers.entries.name.length = 0;
    this.response.headers.entries.value.length = 0;
    this.response.headers.entries.len = 0;
    this.len = 0;
  }

  /** Returns the length of the head, which `head` starts with. */
  parse(this: Pinned<Lines>, head: Bytes, maxHeaders: usize): usize {
    "use noinline";
    let bytes: Bytes;
    if (this.len === 0) {
      bytes = this.parseStatusLine(head);
    } else {
      const len = this.len;
      bytes = len <= head.length ? head.subarray(len) : NOTHING;
    }
    let rest = bytes;
    for (;;) {
      this.len = head.length - rest.length;
      if (rest.length === 0) throw new ThrownResponseStop({ kind: StopKind.Short, value: null });
      if (rest.length >= 1 && (rest[0] === 13 || rest[0] === 10)) return head.length - skipLineEnd(rest).length;
      if (this.response.headers.entries.len >= maxHeaders) throw new ThrownResponseStop({ kind: StopKind.TooManyHeaders });
      rest = this.parseFieldLine(rest);
    }
  }

  parseStatusLine(this: Pinned<Lines>, head: Bytes): Bytes {
    if (head.length < 9) {
      const version: Bytes = 7 <= head.length ? head.subarray(0, 7) : head;
      throw new ThrownResponseStop(startsWith(VERSION, version) ? { kind: StopKind.Short, value: null } : { kind: StopKind.Malformed });
    }
    const minor = head[7];
    const space = head[8];
    const version = head.subarray(0, 7);
    const rest = head.subarray(9);
    if (!isSame(version, VERSION) || !isAsciiDigit(minor) || space !== ch(" ")) throw new ThrownResponseStop({ kind: StopKind.Malformed });
    const rest2 = skipSpaces(rest);
    if (!(rest2.length >= 3 && rest2.length - 3 >= 1 && (rest2[3] === ch(" ") || rest2[3] === 13 || rest2[3] === 10))) {
      if (rest2.length >= 3 && rest2.length - 3 >= 1) throw new ThrownResponseStop({ kind: StopKind.Malformed });
      throw new ThrownResponseStop({ kind: StopKind.Short, value: rest2.length === 0 ? Run.Spaces : null });
    }
    const code = rest2.subarray(0, 3);
    const rest3 = rest2.subarray(3);
    if (!(
      code[0] >= ch("1") &&
      code[0] <= ch("9") &&
      code[1] >= ch("0") &&
      code[1] <= ch("9") &&
      code[2] >= ch("0") &&
      code[2] <= ch("9")
    )) {
      throw new ThrownResponseStop({ kind: StopKind.Malformed });
    }
    // From the start of the line, which leaves a short head enough bytes for a vector.
    const lineLen = byteSetPrefixLen(CONTENT, head);
    const next = skipLineEnd(lineLen <= head.length ? head.subarray(lineLen) : NOTHING);
    const textOffset = head.length - skipSpaces(rest3).length;
    const text = textOffset <= lineLen && lineLen <= head.length ? head.subarray(textOffset, lineLen) : NOTHING;
    this.response.minorVersion = (minor - ch("0")) & 255;
    let statusCode: u32 = 0;
    for (const item of code) statusCode = ((Math.imul(statusCode, 10) >>> 0) + ((item - ch("0")) & 255)) >>> 0;
    this.response.statusCode = statusCode;
    this.response.statusText = pointer(textOffset, text);
    return next;
  }

  /** `rest` is what follows the complete lines. */
  parseFieldLine(this: Pinned<Lines>, rest: Bytes): Bytes {
    "use inline";
    const at = byteSetPrefixLen(CONTENT, rest);
    const bytes: [Bytes, Bytes] = at <= rest.length ? [rest.subarray(0, at), rest.subarray(at)] : [rest, OF_TEXT_TABLE];
    const [line, end] = bytes;
    const at2 = byteSetPrefixLen(TOKEN, rest);
    if (!(at2 <= line.length && at2 >= 1 && line.length - at2 >= 1 && line[at2] === ch(":"))) {
      if (at2 <= line.length && line.length - at2 === 0 && end.length === 0) {
        throw new ThrownResponseStop({ kind: StopKind.Short, value: Run.Token });
      }
      throw new ThrownResponseStop({ kind: StopKind.Malformed });
    }
    const lineName = line.subarray(0, at2);
    const value = line.subarray(at2 + 1);
    const next = skipLineEnd(end);
    const entries = this.response.headers.entries;
    // For a lone field: a small block is cheaper to free on another thread.
    if (entries.name.capacity() === 0 && next.length >= 1 && (next[0] === 13 || next[0] === 10)) {
      const more = Math.max(1 - entries.len, 0);
      entries.name.reserve(more);
      entries.value.reserve(more);
      handleOom2(true);
    }
    const value3 = trimAsciiStart(value);
    const row = new HeaderEntry(pointer(this.len, lineName), pointer(this.len + line.length - value3.length, trimAsciiEnd(value3)));
    entries.name.push(row.name);
    entries.value.push(row.value);
    entries.len++;
    handleOom2(true);
    return next;
  }
}

const VERSION: Bytes = bytesOf("HTTP/1.");

/** `maxLen` keeps both within `u32`. */
function pointer(offset: usize, bytes: Bytes): StringPointer {
  return new StringPointer(offset >>> 0, bytes.length >>> 0);
}

function skipSpaces(bytes: Bytes): Bytes {
  "use inline";
  for (;;) {
    if (!(bytes.length >= 1 && bytes[0] === ch(" "))) break;
    const rest = bytes.subarray(1);
    bytes = rest;
  }
  return bytes;
}

/** For what follows a run of content. RFC 9112 §2.2 allows a lone LF. */
function skipLineEnd(bytes: Bytes): Bytes {
  "use inline";
  if (bytes.length >= 2 && isText(bytes.subarray(0, 2), "\r\n")) {
    const rest = bytes.subarray(2);
    return rest;
  }
  if (bytes.length >= 1 && bytes[0] === 10) {
    const rest = bytes.subarray(1);
    return rest;
  }
  if (bytes.length === 0) throw new ThrownResponseStop({ kind: StopKind.Short, value: Run.Content });
  if (bytes.length === 1 && bytes[0] === 13) throw new ThrownResponseStop({ kind: StopKind.Short, value: null });
  throw new ThrownResponseStop({ kind: StopKind.Malformed });
}

class ThrownResponseStop {
  constructor(readonly error: Stop) {}
}
