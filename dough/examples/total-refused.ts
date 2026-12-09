"use dough";

function at(bytes: Uint8Array, i: int): u8 {
  "use total";
  if (i < 0 || i > bytes.length) return 0;
  return bytes[i];
}

console.log(at(new Uint8Array(1), 0));
