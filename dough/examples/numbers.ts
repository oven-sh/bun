"use dough";

function fnv1a(bytes: Uint8Array): u32 {
  let hash = 0x811c9dc5 | 0;
  for (const b of bytes) hash = Math.imul(hash ^ b, 0x01000193);
  return hash >>> 0;
}

function digit(n: Int<0, 15>): u8 {
  "use total";
  return n < 10 ? 48 + n : 87 + n;
}

function mean(a: u8, b: u8): u8 {
  "use total";
  return (a + b) >> 1;
}

console.log(
  fnv1a(new Uint8Array([100, 111, 117, 103, 104])),
  digit(11),
  mean(250, 200),
  7 / 2,
);
