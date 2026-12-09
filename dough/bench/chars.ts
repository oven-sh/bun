import { latin1 } from "dough";
import { readFileSync } from "node:fs";
import { measure } from "./harness.ts";
import { SOURCE } from "./interner.ts";

function hash(s: string): i32 {
  let h: i32 = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return h;
}

function indent(s: string): int {
  let i = 0;
  while (i < s.length && s.charCodeAt(i) === 32) i++;
  return i;
}

function words(s: string): int {
  let count = 0, wasIn = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i) | 32, isIn = c >= 97 && c <= 122;
    if (isIn && !wasIn) count++;
    wasIn = isIn;
  }
  return count;
}

function shared(a: string, b: string): int {
  let i = 0;
  while (i < a.length && i < b.length && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}

const lines = latin1(new Uint8Array(readFileSync(SOURCE))).split("\n");
measure(8, () => {
  let sum: i32 = 0;
  for (let i = 1; i < lines.length; i++) sum = (sum + hash(lines[i]) + indent(lines[i]) + words(lines[i]) + shared(lines[i - 1], lines[i])) | 0;
  return sum;
});
