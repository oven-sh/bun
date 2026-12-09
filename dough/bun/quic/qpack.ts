"use dough";
"use on demand";
// RFC 9204. Only the peer has a dynamic table, and no stream waits for it.
import { brief, latin1, storeLatin1 } from "dough";
import { Writer } from "../crypto/writer.ts";
import { Field } from "../http2/hpack.ts";
import { codedLength, decode, encode } from "../http2/huffman.ts";

const FIXED = (
  ":authority|:path /|age 0|content-disposition|content-length 0|cookie|date|etag|if-modified-since|if-none-match|last-modified|link|" +
  "location|referer|set-cookie|:method CONNECT|:method DELETE|:method GET|:method HEAD|:method OPTIONS|:method POST|:method PUT|" +
  ":scheme http|:scheme https|:status 103|:status 200|:status 304|:status 404|:status 503|accept */*|accept application/dns-message|" +
  "accept-encoding gzip, deflate, br|accept-ranges bytes|access-control-allow-headers cache-control|" +
  "access-control-allow-headers content-type|access-control-allow-origin *|cache-control max-age=0|cache-control max-age=2592000|" +
  "cache-control max-age=604800|cache-control no-cache|cache-control no-store|cache-control public, max-age=31536000|" +
  "content-encoding br|content-encoding gzip|content-type application/dns-message|content-type application/javascript|" +
  "content-type application/json|content-type application/x-www-form-urlencoded|content-type image/gif|content-type image/jpeg|" +
  "content-type image/png|content-type text/css|content-type text/html; charset=utf-8|content-type text/plain|" +
  "content-type text/plain;charset=utf-8|range bytes=0-|strict-transport-security max-age=31536000|" +
  "strict-transport-security max-age=31536000; includesubdomains|strict-transport-security max-age=31536000; includesubdomains; preload|" +
  "vary accept-encoding|vary origin|x-content-type-options nosniff|x-xss-protection 1; mode=block|:status 100|:status 204|:status 206|" +
  ":status 302|:status 400|:status 403|:status 421|:status 425|:status 500|accept-language|access-control-allow-credentials FALSE|" +
  "access-control-allow-credentials TRUE|access-control-allow-headers *|access-control-allow-methods get|" +
  "access-control-allow-methods get, post, options|access-control-allow-methods options|access-control-expose-headers content-length|" +
  "access-control-request-headers content-type|access-control-request-method get|access-control-request-method post|alt-svc clear|" +
  "authorization|content-security-policy script-src 'none'; object-src 'none'; base-uri 'none'|early-data 1|expect-ct|forwarded|if-range|" +
  "origin|purpose prefetch|server|timing-allow-origin *|upgrade-insecure-requests 1|user-agent|x-forwarded-for|x-frame-options deny|" +
  "x-frame-options sameorigin"
).split("|");

class Table {
  readonly fields: Field[] = FIXED.map(text => new Field(text.split(" ")[0], text.split(" ").slice(1).join(" ")));
  readonly byName = new Map<string, int>();
  readonly byBoth = new Map<string, int>();

  constructor() {
    for (let i = FIXED.length - 1; i >= 0; i--) {
      this.byName.set(this.fields[i].name, i);
      this.byBoth.set(this.fields[i].name + " " + this.fields[i].value, i);
    }
  }
}
let made: Table | null = null;

class Encoder implements Value {
  constructor(
    readonly bytes: Uint8Array,
    public at: int,
  ) {}

  integer(first: u8, bits: u8, n: int): void {
    const most = (1 << bits) - 1;
    this.bytes[this.at++] = first | Math.min(n, most);
    if (n < most) return;
    let rest = n - most;
    for (; rest >= 128; rest = Math.floor(rest / 128)) this.bytes[this.at++] = 128 | rest % 128;
    this.bytes[this.at++] = rest;
  }

  text(first: u8, bits: u8, text: string): void {
    const coded = codedLength(text), isShorter = coded < text.length;
    this.integer(first | (isShorter ? 1 << bits : 0), bits, isShorter ? coded : text.length);
    if (isShorter) encode(text, this.bytes.subarray(this.at, (this.at += coded)));
    else this.at = storeLatin1(this.bytes, this.at, text);
  }
}

/** Names and values, one after the other, with a unit for each byte */
export function pack(fields: string[], neverIndexed: boolean[]): Uint8Array {
  const { byName, byBoth } = (made ??= brief<Table>(() => new Table()));
  const out = new Encoder(new Uint8Array(fields.reduce<int>((sum, text) => sum + text.length + 6, 2)), 2);
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const name = fields[i], value = fields[i + 1], isSecret = neverIndexed[i >> 1];
    const both = isSecret || name.length + value.length > 128 ? undefined : byBoth.get(brief(() => name + " " + value)), known = byName.get(name);
    if (both !== undefined) {
      out.integer(0xc0, 6, both);
      continue;
    }
    if (known !== undefined) out.integer(isSecret ? 0x70 : 0x50, 4, known);
    else out.text(isSecret ? 0x30 : 0x20, 3, name);
    out.text(0, 7, value);
  }
  return out.bytes.slice(0, out.at);
}

let scratch: Uint8Array = new Uint8Array(0);

class Decoder implements Value {
  at: int = 0;
  /** Nothing has been wrong but that the bytes have ended. */
  isShort = false;

  /** -1 if it is wrong */
  integer(block: Uint8Array, bits: u8): int {
    if ((this.isShort = this.at >= block.length)) return -1;
    const most = (1 << bits) - 1;
    let n = block[this.at++] & most;
    if (n < most) return n;
    for (let shift = 0; shift <= 21 && !(this.isShort = this.at >= block.length); shift += 7) {
      const byte = block[this.at++];
      n += (byte & 127) << shift;
      if (byte < 128) return n;
    }
    return -1;
  }

  text(block: Uint8Array, bits: u8): string | null {
    if ((this.isShort = this.at >= block.length)) return null;
    const isCoded = ((block[this.at] >> bits) & 1) === 1, length = this.integer(block, bits);
    if (length < 0 || (this.isShort = length > block.length - this.at)) return null;
    const bytes = block.subarray(this.at, (this.at += length));
    if (!isCoded) return latin1(bytes);
    if (length > 2048) return this.decoded(bytes, new Uint8Array(2 * length + 8));
    if (scratch.length === 0) scratch = new Uint8Array(4096 + 8);
    return this.decoded(bytes, scratch);
  }

  private decoded(bytes: Uint8Array, plain: Uint8Array): string | null {
    const size = decode(bytes, plain);
    return size < 0 ? null : latin1(plain.subarray(0, size));
  }
}

export const enum Answer {
  Inserted = 0,
  Cancelled = 0x40,
  Decoded = 0x80,
}

export function answer(what: Answer, n: int): Uint8Array {
  const out = new Encoder(new Uint8Array(12), 0);
  out.integer(what, what === Answer.Decoded ? 7 : 6, n);
  return out.bytes.slice(0, out.at);
}

function fixed(index: int): Field | null {
  const { fields } = (made ??= new Table());
  return index >= 0 && index < fields.length ? fields[index] : null;
}

/** What the peer has asked to remember */
export class Memory {
  private all: Field[] = [];
  /** How many have been before those in `all`, and before those that count */
  private before: int = 0;
  private gone: int = 0;
  private size: int = 0;
  private capacity: int = 0;
  private readonly begun = new Writer();

  constructor(private readonly most: int) {}

  /** How many there have ever been */
  get count(): int {
    return this.before + this.all.length;
  }

  private at(number: int, limit: int = this.count): Field | null {
    return number >= this.gone && number < limit ? this.all[number - this.before] : null;
  }

  private shrinkTo(size: int): void {
    while (this.size > size) this.size -= this.all[this.gone++ - this.before].size;
    if (this.gone - this.before < 64) return;
    this.all.splice(0, this.gone - this.before);
    this.before = this.gone;
  }

  private instruction(from: Decoder, bytes: Uint8Array): boolean {
    const first = bytes[from.at], n = first >= 128 ? from.integer(bytes, 6) : first >= 64 ? 0 : from.integer(bytes, 5);
    if (n < 0) return false;
    if (first >> 5 === 1) {
      if (n <= this.most) this.shrinkTo((this.capacity = n));
      return n <= this.most;
    }
    let f = first >= 192 ? fixed(n) : first >> 6 === 1 ? null : this.at(this.count - 1 - n);
    if (first >= 64) {
      const name = first < 128 ? from.text(bytes, 5) : (f?.name ?? null), value = name === null ? null : from.text(bytes, 7);
      f = name === null || value === null ? null : new Field(name, value);
    }
    if (f === null || f.size > this.capacity) return false;
    this.shrinkTo(this.capacity - f.size);
    this.all.push(f);
    this.size += f.size;
    return true;
  }

  /** What comes on the stream of the encoder. False if it is wrong. */
  obey(more: Uint8Array): boolean {
    this.begun.add(more);
    const bytes = this.begun.from(0).slice(), from = new Decoder();
    let done = 0;
    while (done < bytes.length && this.instruction(from, bytes)) done = from.at;
    this.begun.drop(done);
    this.begun.shrink();
    return done === bytes.length || (from.isShort && bytes.length - done <= 4 * this.most + 16);
  }

  /** -1 if it cannot be, or they are not there */
  private needed(encoded: int): int {
    const entries = this.most >> 5, range = 2 * entries;
    if (encoded <= 0 || encoded > range) return encoded === 0 ? 0 : -1;
    const n = this.count - (this.count % range) + encoded - 1, needed = n > this.count ? n - range : n;
    return needed > Math.max(this.count - entries, 0) ? needed : -1;
  }

  /** How many it takes to have been told, or -1 if it is wrong or `take` says so */
  unpack(block: Uint8Array, take: (f: Field) => boolean): int {
    const from = new Decoder(), needed = this.needed(from.integer(block, 8)), isBelow = from.at < block.length && block[from.at] >= 128;
    const delta = from.integer(block, 7), base = isBelow ? needed - delta - 1 : needed + delta;
    if (needed < 0 || delta < 0 || (base < 0 && needed > 0)) return -1;
    while (from.at < block.length) {
      const first = block[from.at], isWhole = first >= 128 || first >> 4 === 1, isSpelled = first >> 5 === 1;
      const index = isSpelled ? 0 : from.integer(block, first >= 128 ? 6 : first >= 16 ? 4 : 3);
      if (index < 0) return -1;
      const isFixed = first >= 192 || (first & 0xd0) === 0x50;
      let f = isSpelled ? null : isFixed ? fixed(index) : this.at(first >= 64 ? base - 1 - index : base + index, needed);
      if (!isWhole) {
        const name = isSpelled ? from.text(block, 3) : (f?.name ?? null), value = name === null ? null : from.text(block, 7);
        f = name === null || value === null ? null : new Field(name, value);
      }
      if (f === null || !take(f)) return -1;
    }
    return needed;
  }
}
