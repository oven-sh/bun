"use on demand";
"use among threads";
import { u64 } from "dough";

export class KnownHelpersLowered implements Value {
  constructor(
    readonly functions: u64,
    readonly calls: u64,
  ) {}

  static default(): KnownHelpersLowered {
    return new KnownHelpersLowered(0n, 0n);
  }
}
