"use on demand";

export const enum Status {
  /** A frame, or a flush, is over and all of it was written. */
  Complete,
  Pending,
}
