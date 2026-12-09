"use on demand";

/** Smaller files are copied. */
export const MIN_MAPPED_BYTES: usize = 1 << 20;

/** What an allocator gives a buffer. `Atomics` on a typed array over the bytes needs it. */
export const ALIGNMENT: usize = 16;
