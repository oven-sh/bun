"use dough";

function readVarint(bytes: Uint8Array, from: usize): i32 {
  "use total";
  "use no alloc";
  "use no throw";
  "use noinline";
  let value = 0;
  for (
    let i = from, shift = 0;
    i < bytes.length && shift < 32;
    i++, shift += 7
  ) {
    const b = bytes[i];
    value |= (b & 0x7f) << shift;
    if (b < 0x80) return value;
  }
  return -1;
}

console.log(readVarint(new Uint8Array([0xe5, 0x8e, 0x26]), 0));
