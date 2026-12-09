"use dough";
import { conceal, declassify } from "dough";

function isSame(
  a: Readonly<Secret<Uint8Array>>,
  b: Readonly<Secret<Uint8Array>>,
): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return declassify(difference === 0);
}

const key = conceal(new Uint8Array([1, 2, 3]));
console.log(
  isSame(key, new Uint8Array([1, 2, 3])),
  isSame(key, new Uint8Array([1, 2, 4])),
);
