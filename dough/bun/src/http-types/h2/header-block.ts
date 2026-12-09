"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { saturatingAddUsize } from "../../../rust/formatting.ts";
import type { FrameHeader } from "./frame.ts";
import { DEFAULT_MAX_FRAME_SIZE } from "./settings.ts";

export const enum HeaderBlockError {
  TooManyContinuations,
  TooLarge,
}

/** At most one block is open per connection. A small buffer keeps its capacity between blocks. */
export class HeaderBlockAssembler implements Value {
  constructor(
    readonly block: Inline<Pinned<Buf>>,
    /** The stream whose CONTINUATION has to come next, or 0. */
    public openOn: u32,
    public continuations: u32,
  ) {}

  moved(): HeaderBlockAssembler {
    return new HeaderBlockAssembler(this.block.moved(), this.openOn, this.continuations);
  }

  static default(): Pinned<HeaderBlockAssembler> {
    return new HeaderBlockAssembler(new Buf(), 0, 0);
  }

  /** Returns false for a frame that can't come next. Call it for every frame, before any other check of it. */
  admits(this: Pinned<HeaderBlockAssembler>, header: FrameHeader): boolean {
    "use inline";
    const isContinuation = header.frameType === 9 + 0;
    if (this.openOn === 0) return !isContinuation;
    return isContinuation && header.streamId === this.openOn;
  }

  /** Returns true between a frame without END_HEADERS and the CONTINUATION that has it. */
  isOpen(this: Pinned<HeaderBlockAssembler>): boolean {
    return this.openOn !== 0;
  }

  /** Starts a block with the fragment of a HEADERS or PUSH_PROMISE on `streamId`. Returns true if it's complete. */
  begin(this: Pinned<HeaderBlockAssembler>, streamId: u32, fragment: Bytes, endHeaders: boolean): boolean {
    "use inline";
    this.block.length = 0;
    this.block.add(fragment);
    this.continuations = 0;
    this.openOn = endHeaders ? 0 : streamId;
    return endHeaders;
  }

  /** Appends the fragment of a CONTINUATION that `admits` let through. Returns true if the block is complete. */
  push(this: Pinned<HeaderBlockAssembler>, fragment: Bytes, endHeaders: boolean, maxContinuations: u32, maxLen: usize): boolean {
    this.continuations = (this.continuations + 1) >>> 0;
    if (this.continuations > maxContinuations) throw new ThrownHeaderBlockError(HeaderBlockError.TooManyContinuations);
    if (saturatingAddUsize(this.block.length, fragment.length) > maxLen) throw new ThrownHeaderBlockError(HeaderBlockError.TooLarge);
    this.block.add(fragment);
    if (endHeaders) this.openOn = 0;
    return endHeaders;
  }

  /** Takes the complete block. Hand the buffer back with `recycle`. */
  take(this: Pinned<HeaderBlockAssembler>): Buf {
    "use inline";
    return this.block.taken().moved();
  }

  /** Drops a buffer that outgrew one frame of the default size, so a large block doesn't keep its size for the life of the connection. */
  recycle(this: Pinned<HeaderBlockAssembler>, block: Pinned<Buf>): void {
    "use inline";
    if (block.room.length <= DEFAULT_MAX_FRAME_SIZE) {
      block.length = 0;
      this.block.become(block);
    }
  }
}

export class ThrownHeaderBlockError {
  constructor(readonly error: HeaderBlockError) {}
}
