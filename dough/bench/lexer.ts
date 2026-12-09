import { readFileSync } from "node:fs";
import { measure } from "./harness.ts";
import { SOURCE } from "./interner.ts";

const enum Kind {
  Name,
  Keyword,
  Number,
  Text,
  Mark,
}
type Token = { readonly kind: Kind; readonly start: u32; readonly line: u32 };

const CLASS = new Uint8Array(256);
for (let c = 0; c < 256; c++) CLASS[c] = (c | 32) >= 97 && (c | 32) <= 122 ? 1 : c === 95 ? 1 : c >= 48 && c <= 57 ? 2 : c === 32 || c === 9 || c === 13 ? 4 : 0;
const KEYWORDS = "if do int for char else case void enum goto long break const short while union".split(" ").map(word => new TextEncoder().encode(word));

class Lexer implements Value {
  private at: usize = 0;
  private line: u32 = 1;
  readonly tokens: Token[] = [];

  private isKeyword(src: Uint8Array, start: usize): boolean {
    const length = this.at - start;
    if (length > 5) return false;
    return KEYWORDS.some(word => word.length === length && word.every((c, i) => c === src[start + i]));
  }

  private skipComment(src: Uint8Array): void {
    for (this.at += 2; this.at + 1 < src.length && !(src[this.at] === 42 && src[this.at + 1] === 47); this.at++) if (src[this.at] === 10) this.line++;
    this.at += 2;
  }

  private skipText(src: Uint8Array, quote: u8): void {
    for (this.at++; this.at < src.length && src[this.at] !== quote && src[this.at] !== 10; this.at++) if (src[this.at] === 92) this.at++;
    this.at++;
  }

  run(src: Uint8Array): void {
    while (this.at < src.length) {
      const start = this.at, c = src[start];
      let kind = Kind.Mark;
      if (CLASS[c] === 4 || c === 10) {
        if (c === 10) this.line++;
        this.at++;
        continue;
      } else if (c === 47 && start + 1 < src.length && src[start + 1] === 42) {
        this.skipComment(src);
        continue;
      } else if ((CLASS[c] & 3) !== 0) {
        while (this.at < src.length && (CLASS[src[this.at]] & 3) !== 0) this.at++;
        kind = CLASS[c] === 2 ? Kind.Number : this.isKeyword(src, start) ? Kind.Keyword : Kind.Name;
      } else if (c === 34 || c === 39) {
        this.skipText(src, c);
        kind = Kind.Text;
      } else {
        this.at++;
      }
      this.tokens.push({ kind, start, line: this.line });
    }
  }
}

const src = new Uint8Array(readFileSync(SOURCE));
measure(10, () => {
  const lexer = new Lexer();
  lexer.run(src);
  let sum: i32 = 0;
  for (const t of lexer.tokens) sum = (Math.imul(sum, 31) + t.kind + t.start + t.line) | 0;
  return sum;
});
