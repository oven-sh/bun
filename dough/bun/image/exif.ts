"use dough";
// From runtime/image/exif.rs

function inTiff(tiff: Uint8Array): Int<1, 8> {
  const isBig = tiff.length >= 8 && tiff[0] === 77 && tiff[1] === 77;
  if (tiff.length < 8 || (!isBig && (tiff[0] !== 73 || tiff[1] !== 73))) return 1;
  const short = (at: int): int => (at + 2 > tiff.length ? -1 : isBig ? tiff[at] * 256 + tiff[at + 1] : tiff[at + 1] * 256 + tiff[at]);
  const long = (at: int): int => (isBig ? short(at) * 65536 + short(at + 2) : short(at + 2) * 65536 + short(at));
  if (short(2) !== 42) return 1;
  const directory = long(4);
  for (let left = short(directory), at = directory + 2; left > 0 && short(at) >= 0; left--, at += 12) {
    if (short(at) !== 0x0112) continue;
    const value = short(at + 8);
    return value >= 1 && value <= 8 && short(at + 2) === 3 && long(at + 4) === 1 ? value : 1;
  }
  return 1;
}

/** 1 is upright. */
export function orientationOf(bytes: Uint8Array): Int<1, 8> {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
  for (let at = 2; (at = bytes.indexOf(0xff, at)) >= 0 && at + 4 <= bytes.length; ) {
    const marker = bytes[at + 1], length = bytes[at + 2] * 256 + bytes[at + 3];
    if (marker === 0xff) at++;
    else if (marker === 0 || (marker >= 0xd0 && marker <= 0xd8)) at += 2;
    else if (marker === 0xda || marker === 0xd9 || length < 2 || at + 2 + length > bytes.length) return 1;
    else if (marker === 0xe1 && length >= 8 && [69, 120, 105, 102, 0, 0].every((c, i) => bytes[at + 4 + i] === c))
      return inTiff(bytes.subarray(at + 10, at + 2 + length));
    else at += 2 + length;
  }
  return 1;
}
