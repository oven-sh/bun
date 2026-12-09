"use on demand";
import { ORDINAL_INVALID, type Ordinal } from "../bun-core/util.ts";

/** Represents a position in source code with line and column information */
export class ZigStackFramePosition implements Value {
  constructor(
    readonly line: Ordinal,
    readonly column: Ordinal,
    /** -1 if not present */
    readonly lineStartByte: i32,
  ) {}

  equals(zigStackFramePosition: ZigStackFramePosition): boolean {
    return (
      this.line === zigStackFramePosition.line &&
      this.column === zigStackFramePosition.column &&
      this.lineStartByte === zigStackFramePosition.lineStartByte
    );
  }

  isInvalid(): boolean {
    return this.equals(ZIG_STACK_FRAME_POSITION_INVALID);
  }
}

export const ZIG_STACK_FRAME_POSITION_INVALID: ZigStackFramePosition = new ZigStackFramePosition(ORDINAL_INVALID, ORDINAL_INVALID, -1);
