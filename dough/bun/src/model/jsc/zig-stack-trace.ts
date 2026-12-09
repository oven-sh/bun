"use on demand";
import { subarray } from "dough";
import type { ZigStackFrame } from "../../jsc/zig-stack-frame.ts";

export class ZigStackTrace implements Value {
  constructor(
    readonly frames: Lasting<Pinned<ZigStackFrame>[]>,
    readonly framesLen: u8,
  ) {}

  static fromFrames(frames: Lasting<Pinned<ZigStackFrame>[]>): ZigStackTrace {
    "use inline";
    const framesLen = Math.min(frames.length, 255);
    return new ZigStackTrace(subarray(frames, 0, framesLen), framesLen);
  }
}
