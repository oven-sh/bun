"use on demand";
import { type Bytes, bytesOf } from "../../../rust/bytes.ts";
import { i64 } from "dough";

export const REMOVABLE_FEATURE_STATE_MAGIC: Bytes = bytesOf("BUNFEAT\u0000");

export class RemovedRange implements Value {
  constructor(
    readonly start: i64,
    readonly size: u32,
    readonly feature: u16,
  ) {}

  withSize(value: u32): RemovedRange {
    "use inline";
    return new RemovedRange(this.start, value, this.feature);
  }
}

export const MAX_REMOVED_RANGES: u32 = 0x8000;
