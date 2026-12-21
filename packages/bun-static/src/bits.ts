/** For `BitReader` of static_tier/bits.h. The low bits of a word come first. */
export class BitWriter {
  #words = new Uint32Array(1 << 10);
  length = 0;
  bits(value: number, count: number) {
    const [at, shift, old] = [this.length >>> 5, this.length & 31, this.#words];
    if (at + 4 > old.length) (this.#words = new Uint32Array(2 * old.length)).set(old);
    this.#words[at] |= value << shift;
    if (shift) this.#words[at + 1] = value >>> (32 - shift);
    this.length += count;
  }
  /** In the exponential Golomb code of that order: a 0 for each bit that it has more, a 1, and the bits. */
  number(n: number, order: number) {
    const size = 31 - Math.clz32((n += 1 << order));
    this.bits(1 << (size - order), size - order + 1);
    this.bits(n ^ (1 << size), size);
  }
  step(n: number, order: number) {
    this.number(n > 0 ? 2 * n - 1 : -2 * n, order);
  }
  /** Appends the bytes so far, and starts again. */
  moveTo(out: number[]) {
    for (let at = 0; at < this.length; at += 8) out.push((this.#words[at >>> 5] >>> at) & 255);
    this.#words.fill(0, 0, (this.length >>> 5) + 1);
    this.length = 0;
  }
  finish() {
    return new Uint8Array(this.#words.buffer, 0, (this.length >>> 3) + 8);
  }
}
