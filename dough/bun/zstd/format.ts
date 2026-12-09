"use dough";
"use on demand";
// RFC 8878

export const FRAME = 0xfd2fb528;
export const SKIPPABLE = 0x184d2a50;
export const DICTIONARY = 0xec30a437;
export const MOST_IN_BLOCK = 131072;

/** The numbers of `ZSTD_ErrorCode` */
export const enum Problem {
  None = 0,
  Internal = 1,
  PrefixUnknown = 10,
  FrameParameterUnsupported = 14,
  WindowTooLarge = 16,
  Corruption = 20,
  ChecksumWrong = 22,
  LiteralsHeaderWrong = 24,
  DictionaryCorrupted = 30,
  DictionaryWrong = 32,
  ParameterUnsupported = 40,
  ParameterOutOfBound = 42,
  StageWrong = 60,
  MemoryAllocation = 64,
  DestinationTooSmall = 70,
  SourceSizeWrong = 72,
  NoProgressDestinationFull = 80,
  NoProgressInputEmpty = 82,
}

const TEXTS = new Map<int, [string, string]>([
  [1, ["GENERIC", "Error (generic)"]],
  [10, ["prefix_unknown", "Unknown frame descriptor"]],
  [14, ["frameParameter_unsupported", "Unsupported frame parameter"]],
  [16, ["frameParameter_windowTooLarge", "Frame requires too much memory for decoding"]],
  [20, ["corruption_detected", "Data corruption detected"]],
  [22, ["checksum_wrong", "Restored data doesn't match checksum"]],
  [24, ["literals_headerWrong", "Header of Literals' block doesn't respect format specification"]],
  [30, ["dictionary_corrupted", "Dictionary is corrupted"]],
  [32, ["dictionary_wrong", "Dictionary mismatch"]],
  [40, ["parameter_unsupported", "Unsupported parameter"]],
  [42, ["parameter_outOfBound", "Parameter is out of bound"]],
  [60, ["stage_wrong", "Operation not authorized at current processing stage"]],
  [64, ["memory_allocation", "Allocation error : not enough memory"]],
  [70, ["dstSize_tooSmall", "Destination buffer is too small"]],
  [72, ["srcSize_wrong", "Src size is incorrect"]],
  [80, ["noForwardProgress_destFull", "Operation made no progress over multiple calls, due to output buffer being full"]],
  [82, ["noForwardProgress_inputEmpty", "Operation made no progress over multiple calls, due to input being empty"]],
]);

export function codeOf(problem: Problem): string {
  return "ZSTD_error_" + (TEXTS.get(problem)?.[0] ?? "");
}

export function messageOf(problem: Problem): string {
  return TEXTS.get(problem)?.[1] ?? "";
}

/** In the order in which their tables are described */
export const enum Kind {
  LiteralLength,
  Offset,
  MatchLength,
}

export const enum Encoding {
  Basic,
  Rle,
  Compressed,
  Repeat,
}

export const MOST_SYMBOL: Inline<Uint8Array, 4> = new Uint8Array([35, 31, 52, 0]);
export const MOST_LOG: Inline<Uint8Array, 4> = new Uint8Array([9, 8, 9, 0]);
export const USUAL_LOG: Inline<Uint8Array, 4> = new Uint8Array([6, 5, 6, 0]);
export const USUAL_COUNTS = [
  [4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1],
  [1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1],
  [
    1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
    1, -1, -1, -1, -1, -1, -1, -1,
  ],
];

/** By kind and symbol: a number is a prefix, and so many extra bits behind it. That of a match length is 3 less. */
export const EXTRA: Inline<Uint8Array, 256> = new Uint8Array(256);
export const PREFIX: Inline<Uint8Array, 256> = new Uint8Array(256);
for (let i = 0; i < 32; i++) {
  EXTRA[64 + i] = i;
  PREFIX[i] = PREFIX[128 + i] = i;
  PREFIX[64 + i] = 1;
}
EXTRA.set([1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], 16);
PREFIX.set([8, 9, 10, 11, 6, 7, 4, 5, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 16);
EXTRA.set([1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], 160);
PREFIX.set([16, 17, 18, 19, 10, 11, 6, 7, 4, 5, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 160);
