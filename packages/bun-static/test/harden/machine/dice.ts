export class Dice {
  #state: number;
  constructor(seed: number | string) {
    this.#state = Bun.hash.xxHash32(String(seed)) | 0;
  }
  below = (limit: number) => {
    let x = (this.#state = (this.#state + 0x6d2b79f5) | 0);
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) % limit;
  };
  oneIn = (n: number) => !this.below(n);
  pick = <T>(list: ArrayLike<T>) => list[this.below(list.length)];
  /** Each order of magnitude is as likely. */
  size = (limit: number) => Math.floor((limit + 1) ** (this.below(1000) / 1000)) - 1;
  /** Leaves some out and repeats others, so that a case has much of a few things. */
  favor = <T>(list: T[]) => [this.pick(list), ...list.flatMap(item => Array<T>(this.pick([0, 1, 1, 4])).fill(item))];
  shuffled = <T>(list: T[]) =>
    list
      .map(item => [this.below(2 ** 30), item] as const)
      .sort((a, b) => a[0] - b[0])
      .map(pair => pair[1]);
}
export const times = <T>(length: number, make: (n: number) => T) => Array.from({ length }, (_, n) => make(n));
