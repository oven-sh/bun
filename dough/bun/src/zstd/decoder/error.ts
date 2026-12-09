"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { latin1, letters } from "dough";

const HEADER_OF_LITERALS: Bytes = letters("Header of Literals' block doesn't respect format specification");

const BYTES_OPERATION_MADE_NO_PROGRESS_OVE: Bytes = letters(
  "Operation made no progress over multiple calls, due to output buffer being full",
);

const BYTES_OPERATION_MADE_NO_PROGRESS_OVE_2: Bytes = letters("Operation made no progress over multiple calls, due to input being empty");

/** The values are those of `ZSTD_ErrorCode`, which `node:zlib` exposes. */
export const enum ZstdDecoderErrorError {
  /** For what the types allow and the code rules out. */
  Internal = 1,
  PrefixUnknown = 10,
  FrameParameterUnsupported = 14,
  WindowTooLarge = 16,
  CorruptionDetected = 20,
  ChecksumWrong = 22,
  LiteralsHeaderWrong = 24,
  DictionaryCorrupted = 30,
  DictionaryWrong = 32,
  ParameterUnsupported = 40,
  ParameterOutOfBound = 42,
  StageWrong = 60,
  MemoryAllocation = 64,
  DstSizeTooSmall = 70,
  SrcSizeWrong = 72,
  NoForwardProgressDestFull = 80,
  NoForwardProgressInputEmpty = 82,
}

function errorMessage(self: ZstdDecoderErrorError): Bytes {
  switch (self) {
    case ZstdDecoderErrorError.Internal:
      return letters("Error (generic)");
    case ZstdDecoderErrorError.PrefixUnknown:
      return letters("Unknown frame descriptor");
    case ZstdDecoderErrorError.FrameParameterUnsupported:
      return letters("Unsupported frame parameter");
    case ZstdDecoderErrorError.WindowTooLarge:
      return letters("Frame requires too much memory for decoding");
    case ZstdDecoderErrorError.CorruptionDetected:
      return letters("Data corruption detected");
    case ZstdDecoderErrorError.ChecksumWrong:
      return letters("Restored data doesn't match checksum");
    case ZstdDecoderErrorError.LiteralsHeaderWrong:
      return HEADER_OF_LITERALS;
    case ZstdDecoderErrorError.DictionaryCorrupted:
      return letters("Dictionary is corrupted");
    case ZstdDecoderErrorError.DictionaryWrong:
      return letters("Dictionary mismatch");
    case ZstdDecoderErrorError.ParameterUnsupported:
      return letters("Unsupported parameter");
    case ZstdDecoderErrorError.ParameterOutOfBound:
      return letters("Parameter is out of bound");
    case ZstdDecoderErrorError.StageWrong:
      return letters("Operation not authorized at current processing stage");
    case ZstdDecoderErrorError.MemoryAllocation:
      return letters("Allocation error : not enough memory");
    case ZstdDecoderErrorError.DstSizeTooSmall:
      return letters("Destination buffer is too small");
    case ZstdDecoderErrorError.SrcSizeWrong:
      return letters("Src size is incorrect");
    case ZstdDecoderErrorError.NoForwardProgressDestFull:
      return BYTES_OPERATION_MADE_NO_PROGRESS_OVE;
    default:
      return BYTES_OPERATION_MADE_NO_PROGRESS_OVE_2;
  }
}

export function errorFmt(self: ZstdDecoderErrorError, f: Formatter): true | null {
  "use inline";
  const bytes = errorMessage(self);
  f.add(isUtf8(bytes) ? latin1(bytes) : "");
  return true;
}

export class ThrownZstdDecoderErrorError {
  constructor(readonly error: ZstdDecoderErrorError) {}
}
