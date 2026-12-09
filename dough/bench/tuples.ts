import { measure } from "./harness.ts";

function readVarint(bytes: Uint8Array, at: int): [u32, int] {
  let value: i32 = 0;
  for (let shift = 0; ; shift += 7) {
    const b = bytes[at++];
    value |= (b & 127) << shift;
    if (b < 128) return [value >>> 0, at];
  }
}

function readField(bytes: Uint8Array, from: int): { tag: u32; value: u32; next: int } | null {
  if (from >= bytes.length) return null;
  const [tag, at] = readVarint(bytes, from), [value, next] = readVarint(bytes, at);
  return { tag, value, next };
}

const list: u8[] = [];
let x: i32 = 1;
for (let i = 0; i < 200000; i++) {
  x = (Math.imul(x, 1103515245) + 12345) | 0;
  let n = (i & 1) === 0 ? (x >>> 28) + 1 : x >>> (4 + ((x >>> 8) & 3) * 7);
  for (; n >= 128; n >>>= 7) list.push((n & 127) | 128);
  list.push(n & 127);
}
const data = new Uint8Array(list);

measure(8, () => {
  const sums = new Float64Array(17);
  for (let round = 0; round < 60; round++) for (let f = readField(data, 0); f !== null; f = readField(data, f.next)) sums[f.tag] += f.value;
  return sums[3] + sums[16];
});
