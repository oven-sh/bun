"use on demand";

/** The values are those of `ZSTD_EndDirective`. */
export const enum EndDirective {
  Continue,
  /** Makes all input so far decodable. */
  Flush,
  /** Ends the frame. */
  End,
}
