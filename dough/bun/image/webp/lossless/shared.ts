"use dough";
"use on demand";
// From webp/lossless/mod.rs

export const LITERALS = 256;
export const LENGTHS = 24;
export const DISTANCES = 40;
export const CODE_LENGTH_ORDER = new Uint8Array([17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
/** What the distance codes 1 to 120 stand for: 16 times the rows up, plus 8 less the pixels to the left */
export const NEIGHBORS = new Uint8Array([
  24, 7, 23, 25, 40, 6, 39, 41, 22, 26, 38, 42, 56, 5, 55, 57, 21, 27, 54, 58, 37, 43, 72, 4,
  71, 73, 20, 28, 53, 59, 70, 74, 36, 44, 88, 69, 75, 52, 60, 3, 87, 89, 19, 29, 86, 90, 35, 45,
  68, 76, 85, 91, 51, 61, 104, 2, 103, 105, 18, 30, 102, 106, 34, 46, 84, 92, 67, 77, 101, 107, 50, 62,
  120, 1, 119, 121, 83, 93, 17, 31, 100, 108, 66, 78, 118, 122, 33, 47, 117, 123, 49, 63, 99, 109, 82, 94,
  0, 116, 124, 65, 79, 16, 32, 98, 110, 48, 115, 125, 81, 95, 64, 114, 126, 97, 111, 80, 113, 127, 96, 112,
]);

export const enum Transform {
  Predictor,
  CrossColor,
  SubtractGreen,
  ColorIndexing,
}

/** How many tiles of `1 << bits` it takes */
export function subsampled(size: u16, bits: Int<0, 14>): u16 {
  return ((size + (1 << bits) - 1) >> bits) & 0xffff;
}

/** `1 << bundleBits()` indices into a palette share the green of one pixel. */
export function bundleBits(colors: u16): Int<0, 3> {
  return colors <= 2 ? 3 : colors <= 4 ? 2 : colors <= 16 ? 1 : 0;
}
