import { measure } from "./harness.ts";

class Range {
  constructor(
    readonly from: i32,
    readonly to: i32,
  ) {}

  [Symbol.iterator](): Steps {
    return new Steps(this.from, this.to);
  }
}

class Steps {
  constructor(
    private at: i32,
    private readonly to: i32,
  ) {}

  next(): { readonly done: boolean; readonly value: i32 } {
    return this.at < this.to ? { done: false, value: this.at++ } : { done: true, value: 0 };
  }
}

const sizes: i32[] = [];
for (let i = 0; i < 1000; i++) sizes.push(50 + (Math.imul(i, 37) & 127));

measure(8, () => {
  let sum: i32 = 0;
  for (let round = 0; round < 400; round++) for (const [i, size] of sizes.entries()) for (const k of new Range(i, i + size)) sum = (sum + (k ^ round)) | 0;
  return sum;
});
