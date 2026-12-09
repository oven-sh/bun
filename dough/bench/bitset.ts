import { measure } from "./harness.ts";

function ones(x: u32): int {
  let v = x - ((x >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

class Bits implements Value {
  readonly words: Uint32Array;
  constructor(size: u32) {
    this.words = new Uint32Array((size + 31) >>> 5);
  }
  has(i: u32): boolean {
    return (this.words[i >>> 5] & (1 << i)) !== 0;
  }
  add(i: u32): void {
    this.words[i >>> 5] |= 1 << i;
  }
  addAll(other: Bits): void {
    for (let i = 0; i < this.words.length; i++) this.words[i] |= other.words[i];
  }
  keep(other: Bits): void {
    for (let i = 0; i < this.words.length; i++) this.words[i] &= other.words[i];
  }
  count(): int {
    let n = 0;
    for (const w of this.words) n += ones(w);
    return n;
  }
}

measure(6, () => {
  const size = 20000000;
  const composite = new Bits(size), sevens = new Bits(size), all = new Bits(size);
  for (let i = 2; i * i < size; i++) if (!composite.has(i)) for (let j = i * i; j < size; j += i) composite.add(j);
  for (let i = 0; i < size; i += 7) sevens.add(i);
  let total = 0;
  for (let round = 0; round < 40; round++) {
    all.addAll(round & 1 ? composite : sevens);
    total += all.count();
    all.keep(round & 2 ? composite : sevens);
  }
  return total;
});
