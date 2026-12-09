// The patterns of instructions, for one thread.
import type { Bytes } from "../../rust/bytes.ts";
import { Bound, Encoder, encoderEncode, Link, Manner } from "../all.ts";
import { Buf } from "../own/buf.ts";

export class Patterns {
  private readonly encoder = new Encoder(null, new Buf(), [], [], [], new Buf());

  constructor(private readonly link: Link) {}

  encode(pattern: u32, bound: Bound[], manner: Manner): [Bytes, u32] {
    return encoderEncode(this.encoder, this.link.patterns, pattern, bound, 0, bound.length, manner, this.link.target);
  }
}
