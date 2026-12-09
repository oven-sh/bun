"use dough";
"use on demand";
// RFC 1951

export const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
export const WINDOW = 32768;

export function lengthBits(code: Int<0, 28>): Int<0, 5> {
  return code < 8 || code === 28 ? 0 : (code - 4) >> 2;
}

export function leastLength(code: Int<0, 28>): Int<3, 258> {
  return code === 28 ? 258 : code < 8 ? code + 3 : ((4 | (code & 3)) << lengthBits(code)) + 3;
}

export function distanceBits(code: Int<0, 29>): Int<0, 13> {
  return code < 4 ? 0 : (code - 2) >> 1;
}

export function leastDistance(code: Int<0, 29>): u16 {
  return code < 4 ? code + 1 : ((2 | (code & 1)) << distanceBits(code)) + 1;
}

export function fixedLengths(): Uint8Array {
  const lengths = new Uint8Array(320);
  lengths.fill(8, 0, 288).fill(9, 144, 256).fill(7, 256, 280).fill(5, 288, 320);
  return lengths;
}
