import { latin1 } from "dough";
import { readFileSync } from "node:fs";
import { measure } from "./harness.ts";
import { SOURCE } from "./interner.ts";

function escape(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "<") out += "&lt;";
    else if (c === ">") out += "&gt;";
    else if (c === "&") out += "&amp;";
    else if (c === '"') out += "&quot;";
    else out += c;
  }
  return out;
}

const lines = latin1(new Uint8Array(readFileSync(SOURCE))).split("\n").slice(0, 100000);
measure(8, () => {
  let sum = 0;
  for (const line of lines) {
    const e = escape(line);
    sum += e.length + (e.length > 0 ? e.charCodeAt(e.length >> 1) : 0);
  }
  return sum;
});
