import { latin1 } from "dough";
import { measure } from "./harness.ts";

type Json =
  | { kind: "null" }
  | { kind: "number"; value: number }
  | { kind: "text"; text: string }
  | { kind: "list"; items: Json[] }
  | { kind: "object"; keys: string[]; values: Json[] };

class Parser implements Value {
  private at: usize = 0;

  private text(src: Uint8Array): string {
    const start = ++this.at;
    while (src[this.at] !== 34) this.at++;
    return latin1(src.subarray(start, this.at++));
  }

  value(src: Uint8Array): Json {
    const c = src[this.at];
    if (c === 34) return { kind: "text", text: this.text(src) };
    if (c === 91) {
      const items: Json[] = [];
      for (this.at++; src[this.at] !== 93; ) {
        items.push(this.value(src));
        if (src[this.at] === 44) this.at++;
      }
      this.at++;
      return { kind: "list", items };
    }
    if (c === 123) {
      const keys: string[] = [], values: Json[] = [];
      for (this.at++; src[this.at] !== 125; ) {
        keys.push(this.text(src));
        this.at++;
        values.push(this.value(src));
        if (src[this.at] === 44) this.at++;
      }
      this.at++;
      return { kind: "object", keys, values };
    }
    if (c === 110) {
      this.at += 4;
      return { kind: "null" };
    }
    let n: i32 = 0;
    for (; src[this.at] >= 48 && src[this.at] <= 57; this.at++) n = (n * 10 + src[this.at] - 48) | 0;
    return { kind: "number", value: n };
  }
}

class Printer implements Value {
  readonly out: u8[] = [];

  private text(s: string): void {
    this.out.push(34);
    for (let i = 0; i < s.length; i++) this.out.push(s.charCodeAt(i) & 255);
    this.out.push(34);
  }

  private digits(n: u32): void {
    if (n >= 10) this.digits(Math.trunc(n / 10));
    this.out.push(48 + (n % 10));
  }

  print(v: Json): void {
    if (v.kind === "null") {
      this.out.push(110, 117, 108, 108);
    } else if (v.kind === "number") {
      this.digits(v.value >>> 0);
    } else if (v.kind === "text") {
      this.text(v.text);
    } else if (v.kind === "list") {
      this.out.push(91);
      for (const item of v.items) {
        this.print(item);
        this.out.push(44);
      }
      this.out.push(93);
    } else {
      this.out.push(123);
      for (let i = 0; i < v.keys.length; i++) {
        this.text(v.keys[i]);
        this.out.push(58);
        this.print(v.values[i]);
        this.out.push(44);
      }
      this.out.push(125);
    }
  }
}

const rows: string[] = [];
for (let i = 0; i < 100000; i++) rows.push(`{"id":${i},"name":"user number ${i}","tags":["a","bc","def"],"at":{"x":${i % 1000},"y":${i % 77}},"up":null}`);
const src = new TextEncoder().encode("[" + rows.join(",") + "]");
measure(8, () => {
  const printer = new Printer();
  printer.print(new Parser().value(src));
  return printer.out.length + printer.out[printer.out.length >> 1];
});
