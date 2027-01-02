// The words that a program may use as keys, found without parsing it.

const BITS = 27;
const IS_LETTER = Uint8Array.from({ length: 2 ** 16 }, (_, c) => +(c < 128 && /[\w$]/.test(String.fromCharCode(c))));
const step = (hash: number, c: number) => Math.imul(hash ^ c, 0x9e3779b1) ^ (hash >>> 15);

/** It has too many rather than too few. The linker checks those that it has denied. */
export class Words extends Set<string> {
  denied = new Set<string>();
  #hashes = new Uint8Array(2 ** (BITS - 3));
  constructor(source: string, more: string[]) {
    super(more);
    for (let at = 0; at < source.length; at++) {
      const start = at;
      let [hash, c] = [1, 0];
      while (at < source.length && IS_LETTER[(c = source.charCodeAt(at))]) ((hash = step(hash, c)), at++);
      if (at > start) this.#hashes[hash >>> (35 - BITS)] |= 1 << (hash & 7);
    }
  }
  #hasHashOf(word: string) {
    let hash = 1;
    for (let n = 0; n < word.length; n++) hash = step(hash, word.charCodeAt(n));
    return this.#hashes[hash >>> (35 - BITS)] & (1 << (hash & 7));
  }
  override has(word: string) {
    if (typeof word !== "string") return false;
    const found = super.has(word) || (word.match(/[\w$]+/g) ?? []).every(piece => this.#hasHashOf(piece));
    return (found || this.denied.add(word), found);
  }
}
