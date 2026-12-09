"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Formatter } from "../../rust/formatting.ts";
import { pinned } from "../../rust/vec.ts";
import { Output } from "../model/zstd-decoder/output.ts";
import { compress } from "../model/zstd-encoder.ts";
import { ThrownZstdDecoderErrorError, ZstdDecoderErrorError } from "./decoder/error.ts";
import { compressBound } from "./encoder/index.ts";

export function zstdErrorFmt(self: ZstdError, f: Formatter): true | null {
  "use inline";
  f.add(FromFrom(self));
  return true;
}

/** `compress` to the end of `out`. */
export function compressAppend(out: Pinned<Buf>, bytes: Bytes, level: i32): void {
  const bound = compressBound(bytes.length);
  if (bound === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.SrcSizeWrong);
  out.reserveExactly(bound);
  compress(bytes, pinned(Output.spareCapacity(out, bound)), level);
}

export function FromFrom(zstdError: ZstdError): string {
  "use inline";
  switch (zstdError) {
    case ZstdError.OutOfMemory:
      return "OutOfMemory";
    case ZstdError.InvalidZstdData:
      return "InvalidZstdData";
    case ZstdError.DecompressionFailed:
      return "DecompressionFailed";
    case ZstdError.ZstdDecompressionError:
      return "ZstdDecompressionError";
    default:
      return "ShortRead";
  }
}

export const enum ZstdError {
  /** The output, or the decoder state the frame's window size dictates, could not be allocated. */
  OutOfMemory,
  InvalidZstdData,
  DecompressionFailed,
  ZstdDecompressionError,
  ShortRead,
}

export class ThrownZstdError {
  constructor(readonly error: ZstdError) {}
}
