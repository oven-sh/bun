"use dough";
import { load32, load64, u64, validUtf8, wrapU64 } from "dough";

export class Invalid {
  constructor(readonly message: string) {}
}

export class Reader {
  constructor(
    readonly bytes: Lasting<Uint8Array>,
    public at: u32,
    public end: u32,
  ) {}

  malformed(what: string): never {
    throw new Invalid("WebAssembly.Module doesn't parse at byte " + this.at + ": " + what);
  }

  malformedAt(at: u32, what: string): never {
    this.at = at;
    this.malformed(what);
  }

  byte(what: string): u8 {
    if (this.at >= this.end) this.malformed("can't " + what);
    return this.bytes[this.at++];
  }

  /** -1 at the end. */
  peek(): i32 {
    return this.at < this.end ? this.bytes[this.at] : -1;
  }

  u32(what: string): u32 {
    const first = this.byte(what);
    return first < 128 ? first : this.longU32(first, what);
  }

  private longU32(first: u8, what: string): u32 {
    let value = first & 127;
    for (let shift = 7; shift < 28; shift += 7) {
      const b = this.byte(what);
      value |= (b & 127) << shift;
      if (b < 128) return value >>> 0;
    }
    const last = this.byte(what);
    if (last > 15) this.malformed("can't " + what);
    return (value | (last << 28)) >>> 0;
  }

  i32(what: string): i32 {
    let value = 0;
    for (let shift = 0; shift < 28; shift += 7) {
      const b = this.byte(what);
      value |= (b & 127) << shift;
      if (b < 128) return (value << (25 - shift)) >> (25 - shift);
    }
    const last = this.byte(what);
    if (last > 7 && (last < 0x78 || last > 0x7f)) this.malformed("can't " + what);
    return value | (last << 28);
  }

  /** Of 33 bits. */
  i33(what: string): int {
    let value = 0;
    let unit = 1;
    for (let i = 0; i < 5; i++) {
      const b = this.byte(what);
      value += (b & 127) * unit;
      unit *= 128;
      if (b >= 128) continue;
      if (i === 4 && b > 15 && b < 0x70) break;
      return b >= 64 ? value - unit : value;
    }
    this.malformed("can't " + what);
  }

  private leb64(isSigned: boolean, what: string): u64 {
    let value: u64 = 0n;
    for (let shift = 0; shift < 63; shift += 7) {
      const b = this.byte(what);
      value |= wrapU64(u64(b & 127) << u64(shift));
      if (b < 128) return isSigned && b >= 64 ? value | wrapU64(0xffffffffffffffffn << u64(shift + 7)) : value;
    }
    const last = this.byte(what);
    if (last !== 0 && last !== (isSigned ? 127 : 1)) this.malformed("can't " + what);
    return value | wrapU64(u64(last & 1) << 63n);
  }

  /** The bits. */
  i64(what: string): u64 {
    return this.leb64(true, what);
  }

  u64(what: string): u64 {
    return this.leb64(false, what);
  }

  /** Where they begin. */
  skip(count: u32, what: string): u32 {
    if (count > this.end - this.at) this.malformed("can't " + what);
    this.at += count;
    return this.at - count;
  }

  fixed32(what: string): u32 {
    return load32(this.bytes, this.skip(4, what));
  }

  fixed64(what: string): u64 {
    return load64(this.bytes, this.skip(8, what));
  }

  name(what: string): string {
    const length = this.u32("get " + what + "'s length");
    if (length > this.end - this.at) this.malformed((what.includes("custom") ? "nameLen" : "can't") + " get " + what + " of length " + length);
    const start = this.skip(length, "");
    return validUtf8(this.bytes.subarray(start, start + length)) ?? this.malformed("can't get " + what + " of length " + length);
  }

  count(what: string, most: u32): u32 {
    const n = this.u32("get " + what);
    if (n > most) this.malformed(what + " is too big " + n + " maximum " + most);
    return n;
  }
}
