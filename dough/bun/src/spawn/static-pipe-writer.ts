"use on demand";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import type { IoEvent, Owner } from "../io/owner.ts";
import { PosixBufferedWriter, type WriteResult, WriteStatus } from "../io/pipe-writer.ts";
import { Flags } from "../io/posix-event-loop.ts";
import type { EventLoopHandle } from "../model/event-loop/any-event-loop.ts";
import { AliasableBox } from "../ptr/index.ts";
import type { SysErrorError } from "../sys/error.ts";
import { type File, maybeOwnedFileFrom } from "../sys/file.ts";

/** Writes its source to a pipe and closes it. Dropping it closes the pipe now. */
export class StaticPipeWriter implements Value {
  constructor(readonly state: Pinned<AliasableBox<Pinned<State>>>) {}

  /** `owner` is handed the events, to pass on to `onIo`. */
  static create(owner: Owner, result: Pinned<File> | null, source: Bytes): StaticPipeWriter {
    let resultLives = true;
    try {
      const writer = PosixBufferedWriter.default();
      resultLives = false;
      const state = AliasableBox.new(new State(writer, /* file */ result, source, /* written */ 0));
      let stateLives = true;
      try {
        state.value.writer.setOwner(owner);
        stateLives = false;
        return new StaticPipeWriter(state);
      } finally {
        if (stateLives) state.dropState();
      }
    } finally {
      if (resultLives && result !== null) result.drop();
    }
  }

  pipeState(): PipeState {
    "use inline";
    if (this.state.value.writer.isClosed()) return PipeState.Closed;
    return PipeState.Open;
  }

  start(eventLoop: EventLoopHandle): PipeState {
    const state = this.state.value;
    const old = state.file;
    state.file = null;
    const file = old!;
    state.writer.start(state, maybeOwnedFileFrom(file), true);
    state.writer.setPollFlag(Flags.Socket);
    return this.pipeState();
  }

  onIo(event: IoEvent): PipeState {
    const state = this.state.value;
    state.writer.onIo(state, event);
    return this.pipeState();
  }
}

export class State implements Value {
  constructor(
    readonly writer: PosixBufferedWriter,
    /** Until `start` hands it to `writer`. */
    public file: Pinned<File> | null,
    readonly source: Bytes,
    public written: usize,
  ) {}

  getSource(this: Pinned<State>): Bytes {
    return this.source;
  }

  remaining(this: Pinned<State>): Bytes {
    "use inline";
    const source = this.getSource();
    return this.written <= source.length ? source.subarray(this.written) : NOTHING;
  }

  withBuffer(this: Pinned<State>, f: (a: Bytes) => WriteResult | null): WriteResult | null {
    return f(this.remaining());
  }

  onWrite(this: Pinned<State>, amount: usize, status: WriteStatus): void {
    // Local stringify — `WriteStatus` (upstream bun_io) has no `Debug` impl.
    this.written += amount;
    // After `EndOfFile` the writer closes itself.
    if (status !== WriteStatus.EndOfFile && this.remaining().length === 0) this.writer.close(this);
  }

  onError(this: Pinned<State>, err: Pinned<SysErrorError>): void {
    "use inline";
  }

  onClose(this: Pinned<State>): void {
    "use inline";
  }
}

/** After `Closed` there is nothing left to do but to drop the writer. */
export const enum PipeState {
  Open,
  Closed,
}
