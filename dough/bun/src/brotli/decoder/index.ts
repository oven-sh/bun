"use on demand";

export const enum DecodeStatus {
  /** What is left of the input is not part of the stream. */
  Finished,
  /** All of the input is used up. See `Decoder.has_more_output`. */
  NeedsInput,
  NeedsOutput,
}
