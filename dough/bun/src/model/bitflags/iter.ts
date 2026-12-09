"use on demand";
import { behaviorEq, u8Bitand, u8NePartialEq, u8Not } from "../../common/answers.ts";
import type { VendorPrefix } from "../../css/index.ts";
import type { Flag } from "./traits.ts";

/** The flags that have a name, and then the bits that are left */
export class Iter implements Value {
  constructor(
    public flags: Lasting<Flag[]>,
    public at: usize,
    readonly source: VendorPrefix,
    public remaining: VendorPrefix,
  ) {}

  static privateConstNew(flags: Lasting<Flag[]>, source: VendorPrefix, remaining: VendorPrefix): Iter {
    return new Iter(flags, /* at */ 0, source, remaining);
  }

  next(this: Pinned<Iter>): VendorPrefix | null {
    while (this.at < this.flags.length) {
      const flag = this.flags[this.at];
      this.at++;
      const bits = flag.value;
      if (flag.name !== "" && behaviorEq(u8Bitand(this.source, bits), bits) && u8NePartialEq(u8Bitand(this.remaining, bits), 0)) {
        this.remaining = u8Bitand(this.remaining, u8Not(bits));
        return bits;
      }
    }
    const rest = this.remaining;
    this.remaining = 0;
    return u8NePartialEq(rest, 0) ? rest : null;
  }
}
