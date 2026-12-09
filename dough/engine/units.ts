"use dough";
import { asciiLength, isUtf8 } from "../bun/simd/utf8.ts";
import { readLatin1 } from "../bun/sys/disk.ts";
import { Units, ZEROS } from "../compiler/text.ts";

/** `bytes` begin with `size` bytes of UTF-8. It leaves a byte for each unit, and says how many. */
function squeeze(bytes: Uint8Array, size: int, above: u16[]): int {
  let to = 0;
  for (let i = 0; i < size; ) {
    const b = bytes[i], count = b < 128 ? asciiLength(bytes.subarray(i, size)) : b < 0xe0 ? 2 : b < 0xf0 ? 3 : 4;
    let c = b & (127 >> Math.min(count, 4));
    for (let k = 1; b >= 128 && k < count; k++) c = (c << 6) | (bytes[i + k] & 63);
    if (b < 128) {
      bytes.copyWithin(to, i, i + count);
      to += count;
    } else if (c > 0xffff) {
      above.push((0xd7c0 + (c >> 10)) & 0xffff, 0xdc00 | (c & 1023));
      bytes[to++] = 255;
      bytes[to++] = 255;
    } else {
      if (c >= 255) above.push(c & 0xffff);
      bytes[to++] = Math.min(c, 255) & 255;
    }
    i += count;
  }
  bytes.fill(0, to, size);
  return to;
}

/** Null if it has to be read as a text. `look` gets to see what is not ASCII as it is in the file. */
export function readUnits(path: string, look: (utf8: Uint8Array) => void): Units | null {
  const above: u16[] = [];
  let length = -1;
  const flat = readLatin1(path, ZEROS, (bytes, size) => {
    const all = bytes.subarray(0, size);
    if (asciiLength(all) === size) return void (length = size);
    if ((size >= 3 && all[0] === 0xef && all[1] === 0xbb && all[2] === 0xbf) || !isUtf8(all)) return;
    look(all);
    length = squeeze(bytes, size, above);
  });
  return flat === null || length < 0 ? null : new Units(flat, length, above);
}
