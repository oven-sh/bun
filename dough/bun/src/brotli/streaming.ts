"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { Expanding } from "../../rust/zlib.ts";
import { DecodeStatus } from "./decoder/index.ts";
import { BrotliErrorError, ThrownBrotliErrorError, ThrownErrorDecodeError, decodeErrorIsOutOfMemory } from "./error.ts";
import { decoderDecompressAppending, decoderDefault, decoderHasMoreOutput } from "../model/brotli/decoder.ts";

function stateDefault(): State {
  return { kind: StateKind.NotStarted };
}

const enum StateKind {
  NotStarted,
  Inflating,
  Finished,
  Failed,
}
type State =
  | { readonly kind: StateKind.NotStarted }
  | { readonly kind: StateKind.Inflating }
  | { readonly kind: StateKind.Finished }
  | { readonly kind: StateKind.Failed; readonly value: BrotliErrorError };

/** Decodes a body that arrives in chunks. */
export class StreamingDecoder implements Value {
  constructor(
    public decoder: Expanding,
    public state: State,
  ) {}

  static default(): Pinned<StreamingDecoder> {
    "use inline";
    return new StreamingDecoder(decoderDefault(), stateDefault());
  }

  isInflating(this: Pinned<StreamingDecoder>): boolean {
    return this.state.kind === StateKind.Inflating;
  }

  /** Returns how much of `input` it used, which is not all of it only if `out.len()` reached `maxOutput`. */
  decompress(this: Pinned<StreamingDecoder>, input: Bytes, out: Pinned<Buf>, maxOutput: usize, isDone: boolean): usize {
    const state = this.state;
    switch (state.kind) {
      case StateKind.NotStarted:
      case StateKind.Inflating:
        break;
      case StateKind.Finished:
        return input.length;
      case StateKind.Failed: {
        const error = state.value;
        throw new ThrownBrotliErrorError(error);
      }
    }
    let rest = input;
    let error: BrotliErrorError;
    for (;;) {
      if (out.length >= maxOutput) return input.length - rest.length;
      let status: DecodeStatus | ThrownErrorDecodeError;
      try {
        const ref = new Ref<Expanding>(this.decoder);
        const ref2 = new Ref<Bytes>(rest);
        try {
          status = decoderDecompressAppending(ref, ref2, out, maxOutput);
        } finally {
          this.decoder = ref.value;
          rest = ref2.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownErrorDecodeError)) throw e;
        status = e;
      }
      this.state = { kind: StateKind.Inflating } as State;
      if (!(status instanceof ThrownErrorDecodeError) && status === DecodeStatus.Finished) {
        this.state = { kind: StateKind.Finished } as State;
        return input.length;
      }
      if (
        !(!(status instanceof ThrownErrorDecodeError) && status === DecodeStatus.NeedsOutput) &&
        !(!(status instanceof ThrownErrorDecodeError) && status === DecodeStatus.NeedsInput && decoderHasMoreOutput(this.decoder))
      ) {
        if (!(status instanceof ThrownErrorDecodeError) && status === DecodeStatus.NeedsInput && !isDone)
          throw new ThrownBrotliErrorError(BrotliErrorError.ShortRead);
        if (status instanceof ThrownErrorDecodeError) {
          const statusError = status.error;
          if (decodeErrorIsOutOfMemory(statusError)) {
            error = BrotliErrorError.OutOfMemory;
            break;
          }
        }
        error = BrotliErrorError.BrotliDecompressionError;
        break;
      }
    }
    this.state = { kind: StateKind.Failed, value: error } as State;
    throw new ThrownBrotliErrorError(error);
  }
}
