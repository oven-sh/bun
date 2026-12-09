"use on demand";

export const enum BrotliErrorError {
  BrotliFailedToLoad,
  BrotliDecompressionError,
  /** The output, or the decoder state the stream's window size dictates, could not be allocated. */
  OutOfMemory,
  /** The stream goes on, and more input may come. */
  ShortRead,
}

export function errorName(self: BrotliErrorError): string {
  "use inline";
  switch (self) {
    case BrotliErrorError.BrotliFailedToLoad:
      return "BrotliFailedToLoad";
    case BrotliErrorError.BrotliDecompressionError:
      return "BrotliDecompressionError";
    case BrotliErrorError.OutOfMemory:
      return "OutOfMemory";
    default:
      return "ShortRead";
  }
}

/** The values are those of `BROTLI_DECODER_ERROR_*` in `node:zlib`. */
export const enum DecodeError {
  ExuberantNibble = -1,
  Reserved = -2,
  ExuberantMetaNibble = -3,
  SimpleHuffmanAlphabet = -4,
  SimpleHuffmanSame = -5,
  ClSpace = -6,
  HuffmanSpace = -7,
  ContextMapRepeat = -8,
  BlockLength1 = -9,
  BlockLength2 = -10,
  Transform = -11,
  Dictionary = -12,
  WindowBits = -13,
  Padding1 = -14,
  Padding2 = -15,
  Distance = -16,
  BlockSwitch = -17,
  CompoundDictionary = -18,
  AllocTreeGroups = -22,
  AllocContextMap = -25,
  AllocRingBuffer1 = -26,
  AllocRingBuffer2 = -27,
  /** For what the types allow and the code rules out. */
  Unreachable = -31,
}

export function decodeErrorIsOutOfMemory(self: DecodeError): boolean {
  "use inline";
  if (
    self === DecodeError.AllocTreeGroups ||
    self === DecodeError.AllocContextMap ||
    self === DecodeError.AllocRingBuffer1 ||
    self === DecodeError.AllocRingBuffer2
  )
    return true;
  return false;
}

export class ThrownBrotliErrorError {
  constructor(readonly error: BrotliErrorError) {}
}

export class ThrownErrorDecodeError {
  constructor(readonly error: DecodeError) {}
}
