import { readFileSync } from "node:fs";
import { measure } from "./harness.ts";
import { SOURCE } from "./interner.ts";

function distance(a: Uint8Array, b: Uint8Array): i32 {
  const row = new Int32Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) row[j] = j;
  for (let i = 0; i < a.length; i++) {
    let corner = row[0];
    row[0] = i + 1;
    for (let j = 0; j < b.length; j++) {
      const above = row[j + 1];
      row[j + 1] = Math.min(Math.min(above, row[j]) + 1, corner + (a[i] === b[j] ? 0 : 1));
      corner = above;
    }
  }
  return row[b.length];
}

const src = new Uint8Array(readFileSync(SOURCE));
measure(6, () => distance(src.subarray(100000, 106000), src.subarray(500000, 506000)));
