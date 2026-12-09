"use dough";
import { hexValue } from "../net/address.ts";
import type { Cork } from "../net/socket.ts";
import { ascii, Is, is } from "./bytes.ts";

const enum At {
  Size,
  Extension,
  Quoted,
  Escaped,
  SizeLf,
  Data,
  DataCr,
  DataLf,
  /** The body is whole from here on. */
  TrailerStart,
  TrailerName,
  TrailerValue,
  TrailerLf,
  LastLf,
  Done,
  Failed,
  TooLong,
  Unterminated,
}

const LONGEST_LINE = 16384;
const LONGEST_TRAILERS = 65536;

const HEX = ascii("0123456789abcdef");
const CRLF = ascii("\r\n");
export const LAST_CHUNK = ascii("0\r\n\r\n");

const END_OF_ALL = ascii("\r\n0\r\n\r\n");

export function writeChunk(cork: Cork, bytes: Uint8Array, isLast: boolean = false): void {
  if (bytes.length === 0) return isLast ? cork.add(LAST_CHUNK) : undefined;
  const room = cork.room(16);
  let end = 1;
  for (let n = bytes.length; n >= 16; n = Math.floor(n / 16)) end++;
  for (let n = bytes.length, at = end - 1; at >= 0; n = Math.floor(n / 16), at--) room[at] = HEX[n % 16];
  room.set(CRLF, end);
  cork.wrote(end + 2);
  cork.addBoth(bytes, isLast ? END_OF_ALL : CRLF);
}

/** Takes a chunked body apart, read by read. */
export class Chunks implements Value {
  /** Where the data is that `next` has found. */
  dataStart: usize = 0;
  dataEnd: usize = 0;
  private at: At = At.Size;
  private remaining: Int<0, 9007199254740991> = 0;
  private digits: u8 = 0;
  private extra: u32 = 0;

  /** A request has no trailers, and no blank in an extension. */
  constructor(private readonly isRequest: boolean) {}

  reset(): void {
    this.at = At.Size;
    this.remaining = this.digits = this.extra = 0;
  }

  get isWhole(): boolean {
    return this.at >= At.TrailerStart && this.at <= At.Done;
  }

  get isDone(): boolean {
    return this.at === At.Done;
  }

  get hasFailed(): boolean {
    return this.at >= At.Failed;
  }

  get isTooLong(): boolean {
    return this.at === At.TooLong;
  }

  get isUnterminated(): boolean {
    return this.at === At.Unterminated;
  }

  private size(c: u8): At {
    const digit = hexValue(c);
    if (digit < 0) return this.digits === 0 && !(this.isRequest && c === 59) ? At.Failed : c === 13 ? At.SizeLf : c === 59 ? At.Extension : At.Failed;
    if (this.remaining > 281474976710655 || (this.digits >= 16 && !this.isRequest)) return At.Failed;
    this.remaining = this.remaining * 16 + digit;
    this.digits = Math.min(this.digits + 1, 16);
    return At.Size;
  }

  private extension(c: u8): At {
    if (this.at === At.Extension && c === 13) return At.SizeLf;
    if (this.extra >= LONGEST_LINE - 1) return At.TooLong;
    this.extra++;
    if (this.isRequest) return c > 32 ? At.Extension : At.Failed;
    if (!is(c, Is.Content)) return At.Failed;
    if (this.at === At.Escaped || (this.at === At.Extension && c === 34)) return At.Quoted;
    return this.at === At.Extension || c === 34 ? At.Extension : c === 92 ? At.Escaped : At.Quoted;
  }

  /** What cannot be part of the trailers of a response ends the message. */
  private trailers(bytes: Uint8Array, from: usize): usize {
    let i = from;
    while (i < bytes.length && this.at !== At.Done) {
      const c = bytes[i];
      const at: At = this.at;
      if (at === At.TrailerStart && c === 13) this.at = At.LastLf;
      else if (at === At.LastLf && c === 10) this.at = At.Done;
      else if (this.isRequest) this.at = At.Failed;
      else if (at === At.TrailerName && c === 58) this.at = At.TrailerValue;
      else if (at === At.TrailerValue && c === 13) this.at = At.TrailerLf;
      else if (at === At.TrailerLf && c === 10) this.at = At.TrailerStart;
      else if (at === At.TrailerLf || at === At.LastLf || this.extra >= LONGEST_TRAILERS || !is(c, at === At.TrailerValue ? Is.Content : Is.Token)) break;
      else if (at === At.TrailerStart) this.at = At.TrailerName;
      if (this.at === At.Failed) return i;
      if (this.extra < LONGEST_TRAILERS) this.extra++;
      i++;
    }
    if (i < bytes.length) this.at = At.Done;
    return i;
  }

  /** Data is not given out if what there is of the end of the line after it is wrong. */
  private data(bytes: Uint8Array, from: usize): usize {
    const left = bytes.length - from;
    if (left < 0) return from;
    const count = Math.min(this.remaining, left);
    const end = Math.min(from + count, bytes.length);
    if ((end < bytes.length && bytes[end] !== 13) || (end + 1 < bytes.length && bytes[end + 1] !== 10)) {
      this.at = At.Unterminated;
      if (this.isRequest) return from;
    } else if (count === this.remaining) {
      this.at = At.DataCr;
    }
    this.remaining = Math.max(this.remaining - count, 0);
    this.dataStart = from;
    this.dataEnd = end;
    return end;
  }

  /** Goes on to the end of the next data, of the body, of the message or of `bytes`, and says where that is. */
  next(bytes: Uint8Array, from: usize): usize {
    "use total";
    "use no alloc";
    this.dataStart = this.dataEnd = 0;
    let i = from;
    for (; i < bytes.length; i++) {
      const c = bytes[i];
      switch (this.at) {
        case At.Size:
          this.at = this.size(c);
          break;
        case At.Extension:
        case At.Quoted:
        case At.Escaped:
          this.at = this.extension(c);
          break;
        case At.SizeLf:
          this.at = c !== 10 || this.digits === 0 ? At.Failed : this.remaining === 0 ? At.TrailerStart : At.Data;
          this.digits = this.extra = 0;
          if (this.at === At.TrailerStart) return i + 1;
          break;
        case At.Data:
          return this.data(bytes, i);
        case At.DataCr:
          this.at = c === 13 ? At.DataLf : At.Unterminated;
          break;
        case At.DataLf:
          this.at = c === 10 ? At.Size : At.Unterminated;
          break;
        default:
          return this.at >= At.Done ? i : this.trailers(bytes, i);
      }
    }
    return i;
  }
}
