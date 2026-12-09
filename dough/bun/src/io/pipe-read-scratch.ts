"use on demand";
import { Buf } from "../../rust/buf.ts";
import { pinned } from "../../rust/vec.ts";

const PIPE_READ_BUFFER_SIZE: usize = 0x100 * 0x400;

/** Per-loop scratch for blocking pipe/file reads. Chunks are delivered straight out of it, and a consumer may run user code that starts a nested read while still parsing the chunk, so only one borrower on the thread may hold it at a time. */
export class PipeReadScratch implements Value {
  constructor(
    public inUse: boolean,
    /** Not zeroed, so that the pages that nothing is read into stay untouched. */
    readonly buffer: Inline<Pinned<Buf>>,
  ) {}

  static new(): Pinned<PipeReadScratch> {
    return new PipeReadScratch(false, new Buf());
  }

  /** `null` while a borrower further up the stack still holds the guard. */
  claim(this: Pinned<PipeReadScratch>): Pinned<PipeReadScratchGuard> | null {
    const old = this.inUse;
    this.inUse = true;
    if (old) return null;
    return new PipeReadScratchGuard(this, this.buffer.taken().moved());
  }
}

/** Exclusive claim on the scratch; released on drop. */
export class PipeReadScratchGuard implements Value {
  constructor(
    readonly scratch: Pinned<PipeReadScratch>,
    readonly buffer: Inline<Pinned<Buf>>,
  ) {}

  /** Empty, with capacity for `PIPE_READ_BUFFER_SIZE` bytes. */
  emptyBuffer(this: Pinned<PipeReadScratchGuard>): Pinned<Buf> {
    "use inline";
    this.buffer.length = 0;
    this.buffer.reserveExactly(PIPE_READ_BUFFER_SIZE);
    return this.buffer;
  }

  drop(this: Pinned<PipeReadScratchGuard>): void {
    "use inline";
    const x = pinned(this.buffer.taken());
    this.scratch.buffer.become(x);
    this.scratch.inUse = false;
  }

  [Symbol.dispose](this: Pinned<PipeReadScratchGuard>): void {
    "use inline";
    this.drop();
  }
}
