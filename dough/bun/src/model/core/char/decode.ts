"use on demand";
import { fromU32 } from "../../../../rust/integers.ts";
import { subarray } from "dough";
import { ThrownDecodeUtf16Error } from "../../../common/records.ts";

export class DecodeUtf16 implements Value {
  constructor(
    public units: Lasting<u16[]>,
    public held: u16 | null,
  ) {}

  next(this: Pinned<DecodeUtf16>): u32 | ThrownDecodeUtf16Error | null {
    const old = this.held;
    this.held = null as u16 | null;
    let first2: u16 | null;
    if (old !== null) {
      first2 = old;
    } else {
      const left = this.units;
      if (left.length > 0) this.units = subarray(left, 1);
      first2 = left.length > 0 ? left[0] : null;
    }
    if (first2 === null) return null;
    if ((first2 & 63488) !== 55296) {
      const fromU322 = fromU32(first2);
      if (fromU322 !== null) {
        try {
          return fromU322;
        } catch (e) {
          if (!(e instanceof ThrownDecodeUtf16Error)) throw e;
          return e;
        }
      } else {
        return null;
      }
    }
    if (first2 < 56320) {
      const left = this.units;
      if (left.length > 0) this.units = subarray(left, 1);
      this.held = left.length > 0 ? left[0] : null;
    }
    const held = this.held;
    if (held !== null && first2 < 56320 && (held & 64512) === 56320) {
      const old = this.held;
      this.held = null;
      let x: u16 | null;
      x = old;
      if (x !== null) {
        const x2 = fromU32(0x10000 + ((first2 & 0x3ff) << 10) + (x & 0x3ff));
        if (x2 === null) return null;
        return x2;
      }
    }
    return new ThrownDecodeUtf16Error(first2);
  }
}
