import { readFileSync } from "node:fs";
import { measure } from "./harness.ts";
import { SOURCE } from "./interner.ts";

class Scanner {
  private at: usize = 0;
  private c: i32 = -1;
  private depth: i32 = 0;
  count: usize = 0;
  readonly kinds: Uint8Array;
  readonly depths: Int32Array;

  constructor(private readonly src: Uint8Array) {
    this.kinds = new Uint8Array(this.src.length);
    this.depths = new Int32Array(this.src.length);
  }

  private step(): void {
    this.c = this.at < this.src.length ? this.src[this.at++] : -1;
  }

  private isWord(): boolean {
    return (this.c >= 97 && this.c <= 122) || (this.c >= 65 && this.c <= 90) || (this.c >= 48 && this.c <= 57) || this.c === 95;
  }

  run(): void {
    for (this.step(); this.c !== -1; ) {
      let kind = this.c;
      if (this.isWord()) {
        while (this.isWord()) this.step();
        kind = 1;
      } else {
        if (this.c === 123 || this.c === 40) this.depth = (this.depth + 1) | 0;
        else if (this.c === 125 || this.c === 41) this.depth = (this.depth - 1) | 0;
        this.step();
      }
      this.kinds[this.count] = kind;
      this.depths[this.count++] = this.depth;
    }
  }
}

const text = new Uint8Array(readFileSync(SOURCE));
measure(10, () => {
  const s = new Scanner(text.slice());
  s.run();
  return s.count + s.kinds[s.count >> 1] + s.depths[s.count >> 1];
});
