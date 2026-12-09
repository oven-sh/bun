import { readFileSync } from "node:fs";
import { measure } from "./harness.ts";
import { SOURCE } from "./interner.ts";

class Writer {
  bytes = new Uint8Array(64);
  length: usize = 0;
  escapes = 0;

  private grow(): void {
    const more = new Uint8Array(this.bytes.length * 2);
    more.set(this.bytes);
    this.bytes = more;
  }

  byte(c: u8): void {
    if (this.length === this.bytes.length) this.grow();
    this.bytes[this.length++] = c;
  }

  number(n: u32): void {
    if (n >= 10) this.number(Math.trunc(n / 10));
    this.byte(48 + (n % 10));
  }

  quoted(src: Uint8Array): void {
    this.byte(34);
    for (const c of src) {
      if (c === 34 || c === 92 || c === 9) {
        this.byte(92);
        this.escapes++;
      }
      this.byte(c === 9 ? 116 : c);
    }
    this.byte(34);
  }
}

const src = new Uint8Array(readFileSync(SOURCE));
measure(10, () => {
  const w = new Writer();
  for (let at = 0, line = 1; at < src.length; line++) {
    let end = at;
    while (end < src.length && src[end] !== 10) end++;
    w.number(line);
    w.byte(58);
    w.quoted(src.subarray(at, end));
    w.byte(10);
    at = end + 1;
  }
  return w.length + w.escapes + w.bytes[w.length >> 1];
});
