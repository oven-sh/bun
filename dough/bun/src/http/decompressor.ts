"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { pinned } from "../../rust/vec.ts";
import { BrotliErrorError } from "../brotli/error.ts";
import { StreamingDecoder as BrotliStreamingStreamingDecoder } from "../brotli/streaming.ts";
import type { MutableString } from "../bun-core/string/mutable-string.ts";
import { Encoding, encodingIsCompressed } from "../http-types/encoding.ts";
import {
  ErrorKind,
  type HttpErrorError,
  ThrownHttpErrorError,
  errorFromBrotliErrorError,
  errorFromZlibErrorError,
  viaBrotliError,
  viaZstdError,
} from "./error.ts";
import { isRemoved } from "../model/removable-features/state.ts";
import { Inflater } from "../model/zlib/inflate.ts";
import { StreamingDecoder as StreamingDecoderStreamingDecoder } from "../model/zstd/streaming-decoder.ts";
import { Feature } from "../trim/removable-features/index.ts";
import { ThrownZlibErrorError } from "../zlib/error.ts";
import { GZIP_ID } from "../zlib/format.ts";
import { Container, Status, hasZlibHeader } from "../zlib/inflate/index.ts";

export const enum DecompressorKind {
  Zlib,
  Brotli,
  Zstd,
  None,
}
export type Decompressor =
  | { readonly kind: DecompressorKind.Zlib; readonly value: Pinned<ZlibDecoder> }
  | { readonly kind: DecompressorKind.Brotli; readonly value: Pinned<BrotliStreamingStreamingDecoder> }
  | { readonly kind: DecompressorKind.Zstd; readonly value: Pinned<StreamingDecoderStreamingDecoder> }
  | { readonly kind: DecompressorKind.None };

/** What to do with a compressed stream that still waits for input at the end of the body. */
export const enum UnfinishedStream {
  Reject,
  /** Framing alone ends the body: https://fetch.spec.whatwg.org/#http-network-fetch */
  Accept,
}

class ZlibDecoder implements Value {
  constructor(
    readonly inflater: Inline<Pinned<Inflater>>,
    public state: ZlibState,
  ) {}

  decompress(this: Pinned<ZlibDecoder>, input: Bytes, out: Pinned<Buf>, maxOutput: usize, isDone: boolean): usize {
    const inputLen = input.length;
    for (;;) {
      if (this.state === ZlibState.StreamEnd && input.length !== 0) {
        if (this.inflater.second === Container.Gzip && input[0] === GZIP_ID[0]) {
          this.inflater.reset();
          this.state = ZlibState.Inflating;
        } else {
          this.state = ZlibState.IgnoringRest;
        }
      }
      if (this.state !== ZlibState.Inflating) return inputLen;
      const room = Math.max(maxOutput - out.length, 0);
      if (room === 0) return inputLen - input.length;
      let result: Status | ThrownZlibErrorError;
      try {
        const ref = new Ref<Bytes>(input);
        try {
          result = this.inflater.inflateToVec(ref, out, room);
        } finally {
          input = ref.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownZlibErrorError)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownZlibErrorError) && result === Status.StreamEnd) {
        this.state = ZlibState.StreamEnd;
        continue;
      }
      if (
        !(result instanceof ThrownZlibErrorError) &&
        (result === Status.NeedsInput || result === Status.NeedsOutput) &&
        out.length === maxOutput
      )
        continue;
      if (!(result instanceof ThrownZlibErrorError) && result === Status.NeedsInput && !isDone) {
        throw new ThrownHttpErrorError({ kind: ErrorKind.ShortRead });
      }
      let error: HttpErrorError;
      if (!(result instanceof ThrownZlibErrorError)) {
        error = { kind: ErrorKind.Zlib };
      } else {
        if (!(result instanceof ThrownZlibErrorError)) unreachable();
        const error2 = result.error;
        error = errorFromZlibErrorError(error2);
      }
      this.state = ZlibState.IgnoringRest;
      throw new ThrownHttpErrorError(error);
    }
  }
}

const enum ZlibState {
  Inflating,
  /** Another gzip member may follow (RFC 1952 §2.2). */
  StreamEnd,
  /** Behind an error, or in the stray bytes that some origins append. */
  IgnoringRest,
}

/** Inside a stream: another `decompress_chunk` may produce output with no new input. */
export function decompressorIsMidStream(self: Decompressor): boolean {
  switch (self.kind) {
    case DecompressorKind.Zlib:
      return self.value.state === ZlibState.Inflating;
    case DecompressorKind.Brotli:
      return self.value.isInflating();
    case DecompressorKind.Zstd:
      return self.value.isInflating();
    case DecompressorKind.None:
      return false;
  }
}

function decompressorInit(self: Ref<Decompressor>, encoding: Encoding, bodyStart: Bytes, isDone: boolean): boolean {
  switch (encoding) {
    case Encoding.Gzip:
    case Encoding.Deflate: {
      let container: Container;
      if ((encoding as Encoding) === Encoding.Gzip) {
        container = Container.Gzip;
      } else {
        if (bodyStart.length < 2 && !isDone) return false;
        if (hasZlibHeader(bodyStart)) container = Container.Zlib;
        else container = Container.Raw;
      }
      self.value = {
        kind: DecompressorKind.Zlib,
        value: new ZlibDecoder(Inflater.new(container), ZlibState.Inflating),
      } as Decompressor;
      break;
    }
    case Encoding.Brotli:
      if (isRemoved(Feature.BrotliDecoder)) throw new ThrownHttpErrorError(errorFromBrotliErrorError(BrotliErrorError.BrotliFailedToLoad));
      self.value = { kind: DecompressorKind.Brotli, value: BrotliStreamingStreamingDecoder.default() } as Decompressor;
      break;
    case Encoding.Zstd:
      self.value = { kind: DecompressorKind.Zstd, value: pinned(StreamingDecoderStreamingDecoder.new()) } as Decompressor;
      break;
    default:
      unreachable();
  }
  return true;
}

/**
 * Feed one body chunk `buffer` through the decoder, appending the
 * decompressed output to `bodyOutStr` until it holds `maxOutput` bytes. Creates the
 * decoder on first call. Returns the input bytes consumed. Returns `ShortRead` when more
 * input is needed, unless the body `isDone` and `unfinished` rejects that.
 * Returns 0 and creates no decoder while a deflate body is too short to tell zlib from raw.
 */
export function decompressorDecompressChunk(
  self: Ref<Decompressor>,
  encoding: Encoding,
  buffer: Bytes,
  bodyOutStr: Pinned<MutableString>,
  maxOutput: usize,
  isDone: boolean,
  unfinished: UnfinishedStream,
): usize {
  if (!encodingIsCompressed(encoding)) return buffer.length;
  if (self.value.kind === DecompressorKind.None && !decompressorInit(self, encoding, buffer, isDone)) return 0;
  const out = bodyOutStr.list;
  // A decoder that is not told of the end keeps asking for input.
  const isDone2 = isDone && unfinished === UnfinishedStream.Reject;
  const x = self.value;
  switch (x.kind) {
    case DecompressorKind.Zlib:
      return x.value.decompress(buffer, out, maxOutput, isDone2);
    case DecompressorKind.Brotli: {
      const reader = x.value;
      const via$httpErrorErrorFromBrotliErrorError$ThrownBrotliErrorError2: usize = viaBrotliError(() =>
        reader.decompress(buffer, out, maxOutput, isDone2),
      );
      return via$httpErrorErrorFromBrotliErrorError$ThrownBrotliErrorError2;
    }
    case DecompressorKind.Zstd: {
      const reader = x.value;
      const via$httpErrorErrorFromZstdError$ThrownZstdError2: usize = viaZstdError(() =>
        reader.decompress(buffer, out, maxOutput, isDone2),
      );
      return via$httpErrorErrorFromZstdError$ThrownZstdError2;
    }
    case DecompressorKind.None:
      unreachable();
  }
}
