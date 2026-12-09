"use on demand";

/** What the output so far is. */
export const enum Written {
  /** Memory was refused. */
  Nothing,
  Part,
  /** Enough for all of the input so far. */
  Flushed,
  Whole,
}
