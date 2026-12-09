"use dough";
"use on demand";
// The parser of node:http. What it accepts and how it complains is what Bun's src/http1/message has.
import { u64, wrapU64 } from "dough";
import { hexValue } from "../net/address.ts";
import { ABOVE_SPACE, ascii, FROM_SPACE, Is, is, nextComma, skip, skipBlanks, skipLong, spells, trimBlanks } from "./bytes.ts";
import { Wrong } from "./wrong.ts";

export const ALL_METHODS = (
  "DELETE GET HEAD POST PUT CONNECT OPTIONS TRACE COPY LOCK MKCOL MOVE PROPFIND PROPPATCH SEARCH UNLOCK BIND REBIND UNBIND ACL REPORT MKACTIVITY CHECKOUT MERGE " +
  "M-SEARCH NOTIFY SUBSCRIBE UNSUBSCRIBE PATCH PURGE MKCALENDAR LINK UNLINK SOURCE PRI DESCRIBE ANNOUNCE SETUP PLAY PAUSE TEARDOWN GET_PARAMETER SET_PARAMETER " +
  "REDIRECT RECORD FLUSH QUERY"
).split(" ");
const GET = 1;
const POST = 3;
const CONNECT = 5;
const OPTIONS = 6;
const SOURCE = 33;
export const PRI = 34;
const DESCRIBE = 35;
export const FLUSH = 45;

export const enum Lenient {
  Headers = 1,
  ChunkedLength = 2,
  KeepAlive = 4,
  TransferEncoding = 8,
  Version = 16,
  DataAfterClose = 32,
  OptionalLfAfterCr = 64,
  OptionalCrlfAfterChunk = 128,
  OptionalCrBeforeLf = 256,
  SpacesAfterChunkSize = 512,
  HeaderValueRelaxed = 1024,
}

export const enum Found {
  /** It needs more, or what follows is in another protocol. */
  Nothing,
  Beginning,
  /** The URL or the text of the status */
  FirstText,
  /** There is a name, and `fieldsLeft` is not known or `places` are used up. */
  Name,
  Field,
  /** Another line of the value of the last field */
  MoreOfValue,
  Head,
  Body,
  End,
  Failure,
  Again,
}

export const enum Eof {
  Ignored,
  Completes,
  CutsShort,
}

const enum At {
  AfterFields,
  AfterHead,
  AfterChunkHead,
  MessageDone,
  AfterMessage,
  /** Those from here on look at a byte. */
  Start,
  Closed,
  SizedBody,
  BodyUntilEof,
  BeforeUrl,
  UrlCr,
  UrlLf,
  AfterUrlLine,
  AfterUrl,
  BeforeProtocol,
  AfterVersion,
  RequestLineLf,
  AfterStatusCode,
  StatusTextCr,
  StatusLineLf,
  SectionStart,
  LineStart,
  SectionLf,
  DataCr,
  DataLf,
  SizeStart,
  Size,
  AfterSize,
  ExtensionStart,
  ExtensionName,
  ExtensionValue,
  QuotedValue,
  Escaped,
  AfterQuotedValue,
  SizeLf,
  /** Those from here on need what is after `mark`. */
  Method,
  Protocol,
  Preface,
  StatusCode,
  BeforeValue,
  EmptyValueLf,
  AfterEmptyValue,
  ValueLf,
  AfterValue,
  /** Those from here on are in a text that begins at `from`. */
  Scheme,
  FirstSlash,
  SecondSlash,
  Authority,
  AfterAt,
  Path,
  StatusText,
  Name,
  SpacesInName,
  Length,
  AfterLength,
  Value,
}

const enum Has {
  KeepAlive = 1,
  Close = 2,
  ConnectionUpgrade = 4,
  Upgrade = 8,
  Length = 16,
  Encoding = 32,
  Chunks = 64,
  Trailers = 128,
  NoBody = 256,
  NewProtocol = 512,
  NoSuccessor = 1024,
  BadText = 2048,
}

const enum Kind {
  Other,
  Connection,
  Length,
  Encoding,
  Upgrade,
}

const LONGEST_EXTENSIONS = 16384;
const METHOD_BYTES = ALL_METHODS.map(ascii);
const PROTOCOLS = ["HTTP", "RTSP", "ICE"].map(ascii);
const PREFACE = ascii("\r\n\r\nSM\r\n\r\n");
const CONNECTION = ascii("connection");
const PROXY_CONNECTION = ascii("proxy-connection");
const CONTENT_LENGTH = ascii("content-length");
const TRANSFER_ENCODING = ascii("transfer-encoding");
const UPGRADE = ascii("upgrade");
const KEEP_ALIVE = ascii("keep-alive");
const CLOSE = ascii("close");
const CHUNKED = ascii("chunked");
const authority = new Uint8Array(256);
for (const c of ascii("!$%&'()*+,-.0123456789:;=ABCDEFGHIJKLMNOPQRSTUVWXYZ[]_abcdefghijklmnopqrstuvwxyz~")) authority[c] = 1;

/** Where they begin to differ */
function matching(bytes: Uint8Array, from: usize, word: Uint8Array): usize {
  let at = Math.min(from, bytes.length);
  for (let i = 0; i < word.length && at < bytes.length && bytes[at] === word[i]; i++) at++;
  return at;
}

function kindOf(bytes: Uint8Array, from: usize, to: usize): Kind {
  if (spells(bytes, from, to, CONNECTION) || spells(bytes, from, to, PROXY_CONNECTION)) return Kind.Connection;
  if (spells(bytes, from, to, CONTENT_LENGTH)) return Kind.Length;
  if (spells(bytes, from, to, TRANSFER_ENCODING)) return Kind.Encoding;
  return spells(bytes, from, to, UPGRADE) ? Kind.Upgrade : Kind.Other;
}

function isDigit(c: u8): boolean {
  return c >= 48 && c <= 57;
}

function isLetter(c: u8): boolean {
  return (c | 32) >= 97 && (c | 32) <= 122;
}

function has(bytes: Uint8Array, from: usize, to: usize, c: u8): boolean {
  for (let i = from; i < to && i < bytes.length; i++) if (bytes[i] === c) return true;
  return false;
}

/** Takes a stream of requests or of responses apart. It is given what it has not `done` with, and what has come since. */
export class Messages implements Value {
  /** How far it has got */
  position: usize = 0;
  /** Where the text, the value or the data is that `next` has found */
  from: usize = 0;
  to: usize = 0;
  nameStart: usize = 0;
  nameEnd: usize = 0;
  wrong: Wrong = Wrong.Nothing;
  method: u8 = 0;
  major: u8 = 0;
  minor: u8 = 0;
  status: u16 = 0;
  hasSwitched = false;
  /** How many more the section may have. Less than 0 if nobody has said so. */
  fieldsLeft: number = -1;
  /** For how many more fields there is room with whoever listens */
  places: number = 0;
  private at: At = At.Start;
  private mark: usize = 0;
  private flags: u16 = 0;
  private kind: Kind = Kind.Other;
  private pending: u16 = 0;
  private isFolded = false;
  private remaining: number = 0;
  /** The same while it is read */
  private digits: u64 = 0n;
  private room: number = 0;
  private extensions: number = 0;
  private undelivered: number = 0;

  constructor(
    readonly isRequest: boolean,
    private readonly lenient: u32,
    private readonly most: number,
  ) {}

  private has(what: u16): boolean {
    return (this.flags & what) !== 0;
  }

  private allows(what: Lenient): boolean {
    return (this.lenient & what) !== 0;
  }

  get isUpgrade(): boolean {
    return this.has(Has.NewProtocol);
  }

  get hasBadText(): boolean {
    return this.has(Has.BadText);
  }

  private get isModern(): boolean {
    return this.major > 0 && this.minor > 0;
  }

  private get isPersistent(): boolean {
    return !this.has(Has.Close) && (this.isModern || this.has(Has.KeepAlive));
  }

  private get isBodiless(): boolean {
    return this.has(Has.NoBody) || (this.status >= 100 && this.status <= 199) || this.status === 204 || this.status === 304;
  }

  private get endsWithConnection(): boolean {
    return !this.isBodiless && !this.has(Has.Chunks) && (this.has(Has.Encoding) || !(this.isRequest || this.has(Has.Length)));
  }

  private get canBeFollowed(): boolean {
    if (this.endsWithConnection || this.status === 101) return false;
    if (this.status >= 100 && this.status <= 199) return true;
    return this.status === 204 ? !this.has(Has.Encoding) && this.remaining === 0 : !this.has(Has.Encoding) || this.isModern;
  }

  get keepsAlive(): boolean {
    return this.isPersistent && this.canBeFollowed;
  }

  skipBody(switches: boolean): void {
    this.flags |= switches ? Has.NoBody | Has.NewProtocol : Has.NoBody;
  }

  pause(): void {
    if (this.wrong === Wrong.Nothing) this.wrong = Wrong.Paused;
  }

  resume(): void {
    if (this.wrong === Wrong.Paused || this.wrong === Wrong.PausedAfterHead) this.wrong = Wrong.Nothing;
  }

  finish(): Eof {
    if (this.wrong !== Wrong.Nothing || this.at === At.Start || this.at === At.Closed) return Eof.Ignored;
    if (this.at !== At.BodyUntilEof) return Eof.CutsShort;
    this.at = At.Closed;
    return Eof.Completes;
  }

  /** How much of what it was given it need not see again */
  done(): usize {
    const count = this.at >= At.Method ? Math.min(this.mark, this.position) : this.position;
    this.position = Math.max(this.position - count, 0);
    this.from = Math.max(this.from - count, 0);
    this.to = Math.max(this.to - count, 0);
    this.nameStart = Math.max(this.nameStart - count, 0);
    this.nameEnd = Math.max(this.nameEnd - count, 0);
    this.mark = 0;
    this.undelivered += count;
    this.hasSwitched = false;
    return count;
  }

  // ── steps ──

  private fail(what: Wrong, position: usize): Found {
    this.wrong = what;
    this.position = position;
    return Found.Failure;
  }

  private go(at: At, position: usize): Found {
    this.at = at;
    this.position = position;
    return Found.Again;
  }

  private goIf(allowed: Lenient, at: At, position: usize, otherwise: Wrong): Found {
    return this.allows(allowed) ? this.go(at, position) : this.fail(otherwise, position);
  }

  private begin(at: At, position: usize): Found {
    this.mark = this.from = position;
    return this.go(at, position);
  }

  private deliver(found: Found, next: At): Found {
    this.at = next;
    this.undelivered = 0 - this.position;
    return found;
  }

  private takes(end: usize): boolean {
    const length = end - this.from;
    if (length >= this.room) return false;
    this.room -= length;
    this.to = end;
    return true;
  }

  private short(bytes: Uint8Array): Found {
    if (this.at >= At.Scheme && bytes.length - this.from >= this.room) return this.fail(Wrong.SectionTooLong, bytes.length);
    if (this.at === At.Closed || (this.undelivered + bytes.length) / 8 < this.most + LONGEST_EXTENSIONS) return Found.Nothing;
    return this.fail(this.at === At.SizedBody || (this.at >= At.DataCr && this.at <= At.SizeLf) ? Wrong.ExtensionsTooLong : Wrong.SectionTooLong, bytes.length);
  }

  private afterHead(): Found {
    if (!((this.isPersistent || this.allows(Lenient.KeepAlive)) && this.canBeFollowed)) this.flags |= Has.NoSuccessor;
    const hasLength = this.has(Has.Chunks) || this.remaining > 0;
    if (this.isBodiless || (this.isUpgrade && (this.method === CONNECT || !hasLength))) return this.go(At.MessageDone, this.position);
    if (this.has(Has.Chunks)) return this.go(At.SizeStart, this.position);
    if (!this.endsWithConnection) return this.go(hasLength ? At.SizedBody : At.MessageDone, this.position);
    this.remaining = Infinity;
    if (!this.isRequest || this.allows(Lenient.ChunkedLength)) return this.go(At.BodyUntilEof, this.position);
    return this.goIf(Lenient.TransferEncoding, At.BodyUntilEof, this.position, Wrong.RequestNotChunked);
  }

  private between(): Found {
    switch (this.at) {
      case At.AfterFields: {
        if (this.has(Has.Trailers)) return this.go(At.MessageDone, this.position);
        const switches = this.has(Has.Upgrade) && this.has(Has.ConnectionUpgrade) ? this.isRequest || this.status === 101 : this.method === CONNECT;
        this.flags = switches ? this.flags | Has.NewProtocol : this.flags & ~Has.NewProtocol & 0xffff;
        return this.deliver(Found.Head, At.AfterHead);
      }
      case At.AfterHead:
        return this.afterHead();
      case At.AfterChunkHead:
        if (this.remaining > 0) return this.go(At.SizedBody, this.position);
        this.flags |= Has.Trailers;
        this.room = this.most;
        return this.go(At.LineStart, this.position);
      case At.MessageDone:
        return this.deliver(Found.End, At.AfterMessage);
      default:
        this.hasSwitched = this.isUpgrade || this.status === 101;
        this.at = this.has(Has.NoSuccessor) ? At.Closed : At.Start;
        this.flags &= Has.NewProtocol;
        this.remaining = 0;
        if (!this.hasSwitched) return Found.Again;
        this.resume();
        return Found.Nothing;
    }
  }

  /** Nothing is missing of the body, or of the chunk. */
  get isBodyOver(): boolean {
    return this.remaining === 0;
  }

  private body(bytes: Uint8Array, i: usize): Found {
    const left = bytes.length - i;
    const end = this.remaining >= left ? bytes.length : Math.min(i + (Math.min(this.remaining, 0x7fffffff) >>> 0), bytes.length);
    this.remaining -= end - i;
    this.from = i;
    this.to = this.position = end;
    return this.deliver(Found.Body, this.remaining > 0 ? this.at : this.has(Has.Chunks) ? At.DataCr : At.MessageDone);
  }

  // ── the first line ──

  private readMethod(bytes: Uint8Array, i: usize): Found {
    let end = i;
    let whole: Int<-1, 255> = -1;
    for (let m = 0; m < METHOD_BYTES.length && m < 256; m++) {
      const stop = matching(bytes, i, METHOD_BYTES[m]);
      if (stop < end) continue;
      if (stop > end) whole = -1;
      end = stop;
      if (stop - i === METHOD_BYTES[m].length) whole = m;
      if (whole >= 0 && stop < bytes.length && bytes[stop] === 32) break;
    }
    if (end >= bytes.length) return this.short(bytes);
    if (whole < 0 || bytes[end] !== 32) return this.fail(whole < 0 ? Wrong.Method : Wrong.NoSpaceAfterMethod, end);
    this.method = whole;
    return this.go(At.BeforeUrl, end);
  }

  private failInUrl(c: u8, i: usize, next: usize, what: Wrong): Found {
    return c === 32 || c === 9 || c === 10 || c === 12 || c === 13 ? this.fail(Wrong.WhitespaceInUrl, next) : this.fail(what, i);
  }

  private endUrl(i: usize): Found {
    if (!this.takes(i)) return this.fail(Wrong.SectionTooLong, i);
    this.go(At.UrlCr, i);
    return Found.FirstText;
  }

  private path(bytes: Uint8Array, i: usize): Found {
    const end = skipLong(bytes, i, Is.Visible, ABOVE_SPACE);
    if (end >= bytes.length) return this.go(At.Path, end);
    const c = bytes[end];
    if (c === 32 || c === 13 || c === 10) return this.endUrl(end);
    return this.failInUrl(c, end, end + 1, has(bytes, this.from, end, 35) ? Wrong.FragmentByte : has(bytes, this.from, end, 63) ? Wrong.QueryByte : Wrong.PathByte);
  }

  private fitsProtocol(which: int): boolean {
    const isRtsp = this.method >= DESCRIBE && this.method <= FLUSH;
    if (which === 0) return !isRtsp;
    return which === 1 ? isRtsp || this.method === GET || this.method === POST || this.method === OPTIONS : this.method === SOURCE;
  }

  private protocol(bytes: Uint8Array, i: usize, c: u8): Found {
    const which = c === 72 ? 0 : c === 82 ? 1 : c === 73 ? 2 : 3;
    if (which >= PROTOCOLS.length) return this.fail(Wrong.Protocol, i);
    const slash = matching(bytes, i, PROTOCOLS[which]);
    if (slash - i < PROTOCOLS[which].length) return slash >= bytes.length ? this.short(bytes) : this.fail(Wrong.Protocol, slash);
    if (this.isRequest && !this.fitsProtocol(which)) return this.fail(which === 0 ? Wrong.MethodForHttp : which === 1 ? Wrong.MethodForRtsp : Wrong.MethodForIce, slash);
    if (slash < bytes.length && bytes[slash] !== 47) return this.fail(Wrong.Protocol, slash);
    if (slash + 1 < bytes.length && !isDigit(bytes[slash + 1])) return this.fail(Wrong.MajorVersion, slash + 1);
    if (slash + 2 < bytes.length && bytes[slash + 2] !== 46) return this.fail(Wrong.NoDotInVersion, slash + 2);
    if (slash + 3 >= bytes.length) return this.short(bytes);
    if (!isDigit(bytes[slash + 3])) return this.fail(Wrong.MinorVersion, slash + 3);
    this.major = bytes[slash + 1] & 15;
    this.minor = bytes[slash + 3] & 15;
    const version = this.major * 10 + this.minor;
    if (version === 9 || version === 10 || version === 11 || version === 20) return this.go(At.AfterVersion, slash + 4);
    return this.goIf(Lenient.Version, At.AfterVersion, slash + 4, Wrong.Version);
  }

  private afterVersion(c: u8, i: usize, next: usize): Found {
    if (!this.isRequest) return c === 32 ? this.begin(At.StatusCode, next) : this.fail(Wrong.NoSpaceAfterVersion, i);
    if (this.method === PRI) return this.begin(At.Preface, i);
    if (c === 13) return this.go(At.RequestLineLf, next);
    return c === 10 ? this.goIf(Lenient.OptionalCrBeforeLf, At.RequestLineLf, next, Wrong.NoCrAfterVersion) : this.fail(Wrong.NoCrAfterVersion, i);
  }

  private preface(bytes: Uint8Array, i: usize): Found {
    const end = matching(bytes, i, PREFACE);
    if (end - i === PREFACE.length) return this.fail(Wrong.Http2Preface, end);
    return end >= bytes.length ? this.short(bytes) : this.fail(Wrong.Http2PrefaceByte, end);
  }

  private statusCode(bytes: Uint8Array, i: usize, c: u8): Found {
    if (c === 48 && !this.allows(Lenient.Headers)) return this.fail(Wrong.StatusCode, i);
    let status: u16 = 0;
    let at = i;
    for (let n = 0; n < 3; n++, at++) {
      if (at >= bytes.length) return this.short(bytes);
      if (!isDigit(bytes[at])) return this.fail(Wrong.StatusCode, at);
      status = (status * 10 + (bytes[at] & 15)) & 1023;
    }
    this.status = status;
    return this.go(At.AfterStatusCode, Math.min(at, bytes.length));
  }

  private line(bytes: Uint8Array, from: usize): usize {
    let i = Math.min(from, bytes.length);
    while (i < bytes.length && bytes[i] !== 13 && bytes[i] !== 10) i++;
    return i;
  }

  private statusText(bytes: Uint8Array, i: usize): Found {
    const end = this.line(bytes, i);
    if (skip(bytes, i, Is.Content) < end && !this.allows(Lenient.Headers)) this.flags |= Has.BadText;
    if (end >= bytes.length) return this.go(At.StatusText, end);
    if (!this.takes(end)) return this.fail(Wrong.SectionTooLong, end + 1);
    this.go(At.StatusTextCr, end);
    return Found.FirstText;
  }

  // ── fields ──

  private failInValue(what: Wrong, i: usize, position: usize): Found {
    return this.fail(this.takes(i) ? what : Wrong.SectionTooLong, position);
  }

  private keepName(i: usize, next: usize): Found {
    if (this.fieldsLeft === 0 || i - this.from >= this.room) return this.fail(Wrong.SectionTooLong, next);
    if (this.fieldsLeft < 0 || this.places <= 0) return this.go(At.Name, this.from), Found.Name;
    this.fieldsLeft--;
    this.places--;
    this.takes(i);
    return Found.Again;
  }

  private endName(i: usize, next: usize): Found {
    const kept = this.keepName(i, next);
    if (kept !== Found.Again) return kept;
    this.nameStart = this.from;
    this.nameEnd = i;
    this.isFolded = false;
    if (this.kind === Kind.Length && this.has(Has.Encoding)) return this.goIf(Lenient.ChunkedLength, At.BeforeValue, next, Wrong.LengthAfterEncoding);
    if (this.kind === Kind.Encoding && this.has(Has.Length)) return this.goIf(Lenient.ChunkedLength, At.BeforeValue, next, Wrong.EncodingAfterLength);
    return this.go(At.BeforeValue, next);
  }

  private name(bytes: Uint8Array, i: usize): Found {
    const end = skip(bytes, i, Is.Token);
    if (end >= bytes.length) return this.go(At.Name, end);
    this.kind = kindOf(bytes, this.from, end);
    if (bytes[end] === 58) return this.endName(end, end + 1);
    if (bytes[end] !== 32 || this.kind === Kind.Other) return this.fail(Wrong.NameByte, end);
    if (this.allows(Lenient.Headers)) return this.go(At.SpacesInName, end);
    const kept = this.keepName(end, end + 1);
    return kept === Found.Again ? this.fail(Wrong.WhitespaceInName, end + 1) : kept;
  }

  private get refusesMoreCodings(): boolean {
    return this.isRequest && !this.allows(Lenient.TransferEncoding);
  }

  private beginValue(i: usize, next: usize): Found {
    this.from = i;
    this.digits = 0n;
    if (this.kind === Kind.Length) return this.has(Has.Length) ? this.fail(Wrong.DuplicateLength, i) : this.go(At.Length, i);
    if (this.kind === Kind.Upgrade) this.flags |= Has.Upgrade;
    if (this.kind !== Kind.Encoding) return this.go(At.Value, i);
    if (this.has(Has.Chunks) && this.refusesMoreCodings) return this.failInValue(Wrong.CodingAfterChunked, i, next);
    this.flags = (this.flags | Has.Encoding) & ~Has.Chunks & 0xffff;
    return this.go(At.Value, i);
  }

  private wordAt(bytes: Uint8Array, from: usize, to: usize): u16 {
    if (this.kind === Kind.Encoding) return spells(bytes, from, to, CHUNKED) ? Has.Chunks : 0;
    if (spells(bytes, from, to, KEEP_ALIVE)) return Has.KeepAlive;
    return spells(bytes, from, to, CLOSE) ? Has.Close : spells(bytes, from, to, UPGRADE) ? Has.ConnectionUpgrade : 0;
  }

  /** The last element counts once it is certain that the value does not go on. */
  private list(bytes: Uint8Array, end: usize): Found {
    const stop = Math.min(skip(bytes, this.from, Is.Content), end);
    for (let at = this.from; ; ) {
      const comma = nextComma(bytes, at, stop);
      const start = skipBlanks(bytes, at, comma);
      const word = this.wordAt(bytes, start, trimBlanks(bytes, start, comma));
      if (comma >= stop || comma >= bytes.length) {
        this.pending = stop === end ? word : 0;
        return Found.Again;
      }
      if (word === Has.Chunks && this.refusesMoreCodings) return this.failInValue(Wrong.CodingAfterChunked, comma, comma + 1);
      if (word !== Has.Chunks) this.flags |= word;
      at = comma + 1;
    }
  }

  private value(bytes: Uint8Array, i: usize): Found {
    const end = this.allows(Lenient.Headers) ? this.line(bytes, i) : skipLong(bytes, i, this.allows(Lenient.HeaderValueRelaxed) ? Is.Relaxed : Is.Content, FROM_SPACE);
    const isList = this.kind === Kind.Encoding || (this.kind === Kind.Connection && end < bytes.length);
    if (isList && this.list(bytes, end) === Found.Failure) return Found.Failure;
    if (end >= bytes.length) return this.go(At.Value, end);
    const c = bytes[end];
    if (!this.takes(end)) return this.fail(Wrong.SectionTooLong, c === 13 ? end + 1 : end);
    if (c === 13) return this.go(At.ValueLf, end + 1);
    return c === 10 ? this.goIf(Lenient.OptionalCrBeforeLf, At.ValueLf, end, Wrong.NoCrAfterValue) : this.fail(Wrong.ValueByte, end);
  }

  private afterValue(c: u8, i: usize): Found {
    const found = this.isFolded ? Found.MoreOfValue : Found.Field;
    if (c !== 32 && c !== 9) {
      this.flags |= this.pending;
      this.pending = 0;
      this.at = At.LineStart;
      return found;
    }
    if (!this.allows(Lenient.Headers)) return this.fail(Wrong.FoldedValue, i);
    this.pending &= Has.KeepAlive | Has.Close | Has.ConnectionUpgrade;
    if (this.pending !== 0 || this.kind === Kind.Encoding) this.kind = Kind.Other;
    this.isFolded = true;
    this.at = At.BeforeValue;
    return found;
  }

  private afterEmptyValue(c: u8, i: usize, next: usize): Found {
    if (c === 32 || c === 9) return this.goIf(Lenient.Headers, At.BeforeValue, next, Wrong.ValueByte);
    if (this.kind === Kind.Length || this.kind === Kind.Encoding) return this.fail(this.kind === Kind.Length ? Wrong.EmptyLength : Wrong.EmptyEncoding, i);
    this.from = this.to = i;
    this.at = At.LineStart;
    return Found.Field;
  }

  // ── chunks ──

  private extend(count: int, at: At, position: usize): Found {
    this.extensions += count;
    return this.extensions > LONGEST_EXTENSIONS ? this.fail(Wrong.ExtensionsTooLong, position) : this.go(at, position);
  }

  private extension(bytes: Uint8Array, i: usize): Found {
    const isName = this.at === At.ExtensionName;
    const end = skip(bytes, i, Is.Token);
    if (end >= bytes.length) return this.extend(end - i, this.at, end);
    const c = bytes[end];
    if (isName ? c === 61 : c === 34) return this.extend(isName ? end - i : end - i + 1, isName ? At.ExtensionValue : At.QuotedValue, end + 1);
    if (this.extend(end - i, c === 59 ? At.ExtensionStart : At.SizeLf, c === 10 ? end : end + 1) === Found.Failure) return Found.Failure;
    if (c === 10) return this.goIf(Lenient.OptionalCrBeforeLf, At.SizeLf, end, isName ? Wrong.NoCrAfterExtensionName : Wrong.NoCrAfterExtensionValue);
    return c === 59 || c === 13 ? Found.Again : this.fail(isName ? Wrong.ExtensionNameByte : Wrong.ExtensionValueByte, end + 1);
  }

  private quoted(bytes: Uint8Array, i: usize): Found {
    const end = skip(bytes, i, Is.Quoted);
    if (end >= bytes.length) return this.extend(end - i, At.QuotedValue, end);
    const c = bytes[end];
    return c === 34 || c === 92 ? this.extend(end - i + 1, c === 34 ? At.AfterQuotedValue : At.Escaped, end + 1) : this.fail(Wrong.QuotedExtensionByte, end + 1);
  }

  private size(c: u8, i: usize, next: usize): Found {
    const digit = hexValue(c);
    if (digit < 0) return this.at === At.Size ? this.go(At.AfterSize, i) : this.fail(Wrong.ChunkSizeByte, i);
    if (this.at === At.SizeStart) (this.extensions = 0), (this.digits = 0n);
    return this.digits > 0xfffffffffffffffn ? this.fail(Wrong.ChunkSizeOverflow, next) : this.append(16n, digit & 15, At.Size, next);
  }

  private append(base: u64, digit: u8, at: At, next: usize): Found {
    this.digits = wrapU64(this.digits * base + u64(digit));
    this.remaining = Number(this.digits);
    return this.go(at, next);
  }

  private afterSize(c: u8, i: usize, next: usize): Found {
    if (c === 13 || c === 59) return this.go(c === 13 ? At.SizeLf : At.ExtensionStart, next);
    if (c === 10) return this.goIf(Lenient.OptionalCrBeforeLf, At.SizeLf, next, Wrong.NoCrAfterChunkSize);
    return c === 32 || c === 9 ? this.goIf(Lenient.SpacesAfterChunkSize, At.AfterSize, next, Wrong.ChunkSizeByte) : this.fail(Wrong.ChunkSizeByte, i);
  }

  private step(bytes: Uint8Array, i: usize, next: usize, c: u8): Found {
    const isNewline = c === 13 || c === 10;
    const isBlank = c === 32 || c === 9;
    switch (this.at) {
      case At.Start:
        if (isNewline) return this.go(At.Start, next);
        this.room = this.most;
        this.begin(this.isRequest ? At.Method : At.Protocol, i);
        return Found.Beginning;
      case At.Closed:
        if (this.allows(Lenient.DataAfterClose)) return this.go(At.Closed, bytes.length);
        return isNewline ? this.go(At.Closed, next) : this.fail(Wrong.DataAfterClose, next);
      case At.SizedBody:
      case At.BodyUntilEof:
        return this.body(bytes, i);
      case At.Method:
        return this.readMethod(bytes, i);
      case At.BeforeUrl:
        if (c === 32) return this.go(At.BeforeUrl, next);
        if (this.method === CONNECT) return this.begin(At.Authority, i);
        if (c === 47 || c === 42) return this.begin(At.Path, i);
        return isLetter(c) ? this.begin(At.Scheme, i) : this.failInUrl(c, i, next, Wrong.UrlStartByte);
      case At.Scheme:
        return isLetter(c) || c === 58 ? this.go(c === 58 ? At.FirstSlash : At.Scheme, next) : this.failInUrl(c, i, next, Wrong.SchemeByte);
      case At.FirstSlash:
        return c === 47 ? this.go(At.SecondSlash, next) : this.failInUrl(c, i, next, Wrong.SchemeByte);
      case At.SecondSlash:
        return c === 47 ? this.go(At.Authority, next) : this.fail(Wrong.SchemeByte, i);
      case At.Authority:
        if (authority[c] !== 0 || c === 64) return this.go(c === 64 ? At.AfterAt : At.Authority, next);
        if (c === 47 || c === 63) return this.go(At.Path, i);
        return c === 32 || isNewline ? this.endUrl(i) : this.failInUrl(c, i, next, Wrong.AuthorityByte);
      case At.AfterAt:
        return c === 64 ? this.fail(Wrong.DoubleAtInUrl, next) : this.go(At.Authority, i);
      case At.Path:
        return this.path(bytes, i);
      case At.UrlCr:
        return c === 10 ? this.goIf(Lenient.OptionalCrBeforeLf, At.AfterUrlLine, next, Wrong.NoCrlfAfterUrl) : this.go(c === 32 ? At.AfterUrl : At.UrlLf, next);
      case At.UrlLf:
        return c === 10 ? this.go(At.AfterUrlLine, next) : this.fail(Wrong.NoCrlfAfterUrl, i);
      case At.AfterUrlLine:
        this.major = 0;
        this.minor = 9;
        return c === 9 || c === 12 ? this.fail(Wrong.WhitespaceInUrl, next) : this.go(At.SectionStart, i);
      case At.AfterUrl:
        return c === 9 || c === 12 ? this.fail(Wrong.WhitespaceInUrl, next) : this.go(At.BeforeProtocol, i);
      case At.BeforeProtocol:
        return c === 32 ? this.go(At.BeforeProtocol, next) : this.begin(At.Protocol, i);
      case At.Protocol:
        return this.protocol(bytes, i, c);
      case At.AfterVersion:
        return this.afterVersion(c, i, next);
      case At.Preface:
        return this.preface(bytes, i);
      case At.RequestLineLf:
        return c === 10 ? this.go(At.SectionStart, next) : this.goIf(Lenient.OptionalLfAfterCr, At.SectionStart, i, Wrong.NoLfAfterVersion);
      case At.StatusCode:
        return this.statusCode(bytes, i, c);
      case At.AfterStatusCode:
        if (c === 32) return this.begin(At.StatusText, next);
        if (c === 13) return this.go(At.StatusLineLf, next);
        return c === 10 ? this.goIf(Lenient.OptionalCrBeforeLf, At.SectionStart, next, Wrong.StatusLineByte) : this.fail(Wrong.StatusLineByte, i);
      case At.StatusText:
        return this.statusText(bytes, i);
      case At.StatusTextCr:
        return c === 13 ? this.go(At.StatusLineLf, next) : this.goIf(Lenient.OptionalCrBeforeLf, At.SectionStart, next, Wrong.NoCrAfterStatusLine);
      case At.StatusLineLf:
        return c === 10 ? this.go(At.SectionStart, next) : this.goIf(Lenient.OptionalLfAfterCr, At.SectionStart, i, Wrong.NoLfAfterCr);
      case At.SectionStart:
        return c === 32 ? this.goIf(Lenient.Headers, At.LineStart, next, Wrong.SpaceAfterStartLine) : this.go(At.LineStart, i);
      case At.LineStart:
        if (c === 13) return this.go(At.SectionLf, next);
        if (c === 10) return this.goIf(Lenient.OptionalCrBeforeLf, At.AfterFields, next, Wrong.WhitespaceInName);
        return c === 58 ? this.fail(Wrong.NameByte, i) : this.begin(At.Name, i);
      case At.Name:
        return this.name(bytes, i);
      case At.SpacesInName:
        return c === 32 ? this.go(At.SpacesInName, next) : c === 58 ? this.endName(i, next) : this.go(At.Name, i);
      case At.BeforeValue:
        if (this.isFolded) return this.beginValue(i, next);
        if (isBlank || c === 13) return this.go(isBlank ? At.BeforeValue : At.EmptyValueLf, next);
        return c === 10 ? this.goIf(Lenient.OptionalCrBeforeLf, At.AfterEmptyValue, next, Wrong.ValueByte) : this.beginValue(i, next);
      case At.EmptyValueLf:
        return c === 10 ? this.go(At.AfterEmptyValue, next) : this.goIf(Lenient.Headers, At.AfterEmptyValue, i, Wrong.NoLfAfterCr);
      case At.AfterEmptyValue:
        return this.afterEmptyValue(c, i, next);
      case At.Length:
        if (!isDigit(c)) return this.go(At.AfterLength, i);
        return this.digits > (c > 53 ? 1844674407370955160n : 1844674407370955161n) ? this.failInValue(Wrong.LengthOverflow, next, next) : this.append(10n, c & 15, At.Length, next);
      case At.AfterLength:
        if (isNewline) this.flags |= Has.Length;
        return isBlank ? this.go(At.AfterLength, next) : isNewline ? this.go(At.Value, i) : this.failInValue(Wrong.LengthByte, i, i);
      case At.Value:
        return this.value(bytes, i);
      case At.ValueLf:
        return c === 10 ? this.go(At.AfterValue, next) : this.fail(Wrong.NoLfAfterValue, i);
      case At.AfterValue:
        return this.afterValue(c, i);
      case At.SectionLf:
        return c === 10 ? this.go(At.AfterFields, next) : this.goIf(Lenient.OptionalLfAfterCr, At.AfterFields, i, Wrong.NoLfAfterFields);
      case At.DataCr:
        return c === 10 ? this.goIf(Lenient.OptionalCrBeforeLf, At.SizeStart, next, Wrong.NoCrAfterChunkData) : this.go(At.DataLf, c === 13 ? next : i);
      case At.DataLf:
        return c === 10 ? this.go(At.SizeStart, next) : this.goIf(Lenient.OptionalCrlfAfterChunk, At.SizeStart, i, Wrong.NoLfAfterChunkData);
      case At.SizeStart:
      case At.Size:
        return this.size(c, i, next);
      case At.AfterSize:
        return this.afterSize(c, i, next);
      case At.ExtensionStart:
        return c === 13 || c === 32 ? this.fail(Wrong.ExtensionStartByte, next) : this.go(At.ExtensionName, i);
      case At.ExtensionName:
      case At.ExtensionValue:
        return this.extension(bytes, i);
      case At.QuotedValue:
        return this.quoted(bytes, i);
      case At.Escaped:
        return is(c, Is.Content) ? this.extend(1, At.QuotedValue, next) : this.fail(Wrong.EscapedExtensionByte, next);
      case At.AfterQuotedValue:
        if (c === 59 || c === 13) return this.go(c === 59 ? At.ExtensionStart : At.SizeLf, next);
        return c === 10 ? this.goIf(Lenient.OptionalCrBeforeLf, At.SizeLf, i, Wrong.NoCrAfterExtensionValue) : this.fail(Wrong.AfterQuotedExtension, i);
      default:
        return c === 10 ? this.go(At.AfterChunkHead, next) : this.goIf(Lenient.OptionalLfAfterCr, At.AfterChunkHead, i, Wrong.NoLfAfterChunkSize);
    }
  }

  next(bytes: Uint8Array): Found {
    "use total";
    "use no alloc";
    for (;;) {
      const i = this.position;
      const found = this.at < At.Start ? this.between() : i >= bytes.length ? this.short(bytes) : this.step(bytes, i, i + 1, bytes[i]);
      if (found !== Found.Again) return found;
    }
  }
}
