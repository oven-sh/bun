"use dough";
// Reads the presentation language of TLS, and DER (X.690).
import { declassify } from "dough";
import { isEqual } from "./bytes.ts";

export type Bytes = Lasting<Uint8Array>;
export const NOTHING: Bytes = new Uint8Array(0);

export class Malformed extends Error {}

export function malformed(why: string = "malformed"): never {
  throw new Malformed(why);
}

export const enum Tag {
  Boolean = 1,
  Integer = 2,
  Bits = 3,
  Octets = 4,
  Null = 5,
  Id = 6,
  Utf8 = 12,
  Numeric = 18,
  Printable = 19,
  Teletex = 20,
  Ascii = 22,
  ShortTime = 23,
  LongTime = 24,
  Visible = 26,
  FourBytes = 28,
  TwoBytes = 30,
  Sequence = 48,
  Set = 49,
  Implicit = 128,
  Explicit = 160,
}

/** Where the contents of the element at `at` begin and end. Tags and lengths are not secret. */
export function extent(bytes: Uint8Array, at: usize): [usize, usize] {
  "use total";
  if (at + 2 > bytes.length || (declassify(bytes[at]) & 31) === 31) malformed();
  const first = declassify(bytes[at + 1]);
  const start = at + 2 + (first < 128 ? 0 : first - 128);
  if (first === 128 || first > 131 || start > bytes.length) malformed();
  let length = first < 128 ? first : 0;
  for (let i = at + 2; i < start; i++) length = ((length << 8) | declassify(bytes[i])) & 0xffffff;
  const end = start + length;
  if ((first > 128 && length < (first === 129 ? 128 : first === 130 ? 256 : 65536)) || end > bytes.length) malformed();
  return [start, end];
}

export class Reader implements Value {
  constructor(public rest: Bytes) {}

  isEmpty(): boolean {
    return this.rest.length === 0;
  }

  finish(): void {
    if (this.rest.length > 0) malformed();
  }

  take(count: int): Bytes {
    if (count > this.rest.length) malformed();
    const part = this.rest.subarray(0, count);
    this.rest = this.rest.subarray(count);
    return part;
  }

  private number(size: u8): Int<0, 0xffffff> {
    let n: Int<0, 0xffffff> = 0;
    for (const byte of this.take(size)) n = ((n << 8) | byte) & 0xffffff;
    return n;
  }

  u8(): u8 {
    return this.number(1) & 255;
  }

  u16(): u16 {
    return this.number(2) & 65535;
  }

  u32(): u32 {
    const high = this.u16();
    return ((high << 16) | this.u16()) >>> 0;
  }

  /** What comes after its length, which has so many bytes. */
  sized(size: 1 | 2 | 3): Bytes {
    return this.take(this.number(size));
  }

  list(size: 1 | 2 | 3): Reader {
    return new Reader(this.sized(size));
  }

  // ── DER ──

  /** -1 at the end. */
  tag(): Int<-1, 255> {
    const rest = this.rest;
    return rest.length > 0 ? rest[0] : -1;
  }

  any(): Bytes {
    const [start, end] = extent(this.rest, 0);
    return this.take(end).subarray(start);
  }

  /** With its tag and length. */
  whole(tag: u8): Bytes {
    if (this.tag() !== tag) malformed();
    return this.take(extent(this.rest, 0)[1]);
  }

  contents(tag: u8): Bytes {
    if (this.tag() !== tag) malformed();
    return this.any();
  }

  inside(tag: u8): Reader {
    return new Reader(this.contents(tag));
  }

  /** Empty if it is not there. */
  optional(tag: u8): Bytes {
    return this.tag() === tag ? this.any() : NOTHING;
  }

  /** False if it is not there. */
  boolean(): boolean {
    if (this.tag() !== Tag.Boolean) return false;
    const value = this.any();
    if (value.length !== 1 || (value[0] !== 0 && value[0] !== 255)) malformed();
    return value[0] === 255;
  }

  integer(): Bytes {
    const n = this.contents(Tag.Integer);
    if (n.length === 0 || (n.length > 1 && ((n[0] === 0 && n[1] < 128) || (n[0] === 255 && n[1] > 127)))) malformed();
    return n;
  }

  /** Without a zero before it. */
  unsigned(): Bytes {
    const n = this.integer();
    if (n.length === 0 || n[0] > 127) malformed();
    return n[0] === 0 ? n.subarray(1) : n;
  }

  small(): Int<0, 0xffffff> {
    const n = this.unsigned();
    if (n.length > 3) malformed();
    return new Reader(n).number(n.length);
  }

  /** Of whole bytes. */
  bits(): Bytes {
    const all = this.contents(Tag.Bits);
    if (all.length === 0 || all[0] !== 0) malformed();
    return all.subarray(1);
  }
}

export function only(bytes: Bytes, tag: u8): Reader {
  const outer = new Reader(bytes);
  const inner = outer.inside(tag);
  outer.finish();
  return inner;
}

/** The last byte of an identifier that has one more than `before`, or -1. */
export function arc(id: Uint8Array, before: Uint8Array): Int<-1, 255> {
  return id.length > 0 && isEqual(id.subarray(0, id.length - 1), before) ? id[id.length - 1] : -1;
}
