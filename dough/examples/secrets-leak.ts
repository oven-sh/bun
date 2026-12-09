"use dough";
import { conceal } from "dough";

function isSame(a: Uint8Array, b: Uint8Array): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const key = conceal(new Uint8Array([1, 2, 3]));
console.log(isSame(new Uint8Array(3), new Uint8Array(3)));
isSame(key, new Uint8Array(3));
