"use dough";
import { ctz64, equalBits, load, splat8, widest } from "dough";

function indexOf(bytes: Uint8Array, wanted: u8): int {
  return widest(d => {
    const pattern = splat8(d, wanted);
    let i = 0;
    for (; i + d.bytes <= bytes.length; i += d.bytes) {
      const hits = equalBits(load(d, bytes, i), pattern);
      if (hits !== 0n) return i + ctz64(hits);
    }
    for (; i < bytes.length; i++) if (bytes[i] === wanted) return i;
    return -1;
  });
}

const line = new Uint8Array(200);
line[150] = 10;
console.log(indexOf(line, 10), indexOf(line, 11));
