// Helpers of a hash take unsigned words, above and below 2^31, and now and then what is no number; the loop that calls them answers the same.
const rotate = (word, n) => (word >>> n) | (word << (32 - n));
const choose = (x, y, z) => (x & y) ^ (~x & z);
const most = (x, y, z) => (x & y) ^ (x & z) ^ (y & z);
const sum = (a, b) => (a + b) >>> 0;
const sumOfFour = (a, b, c, d) => (a + b + c + d) >>> 0;
class Digest {
  constructor(start) {
    this.h = start.slice();
    this.k = Array.from({ length: 64 }, (_, i) => (Math.sin(i + 1) * 4294967296) >>> 0);
    this.W = new Array(64);
  }
  update(message, odd, at) {
    const W = this.W;
    for (let i = 0; i < 16; i++) W[i] = message[i];
    for (let i = 16; i < W.length; i++)
      W[i] = sumOfFour(rotate(W[i - 2], 17), W[i - 7], rotate(W[i - 15], 7), W[i - 16]);
    if (at >= 0) W[at] = odd;
    let [a, b, c, d, e, f, g, h] = this.h;
    for (let i = 0; i < W.length; i++) {
      const t = sum(sum(h, rotate(e, 6)), sum(choose(e, f, g), sum(this.k[i], W[i])));
      const u = sum(rotate(a, 2), most(a, b, c));
      h = g;
      g = f;
      f = e;
      e = sum(d, t);
      d = c;
      c = b;
      b = a;
      a = sum(t, u);
    }
    this.h = [
      sum(this.h[0], a),
      sum(this.h[1], b),
      sum(this.h[2], c),
      sum(this.h[3], d),
      sum(this.h[4], e),
      sum(this.h[5], f),
      sum(this.h[6], g),
      sum(this.h[7], h),
    ];
    return this;
  }
}
const out = [];
const starts = [
  [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19],
  [1, 2, 3, 4, 5, 6, 7, 8],
  [0.5, -1, 2 ** 40, NaN, undefined, null, "7", true],
];
for (const start of starts) {
  for (const [odd, at] of [
    [0, -1],
    [undefined, 5],
    ["text", 20],
    ["12", 40],
    [null, 63],
    [2 ** 53, 30],
    [-0.5, 1],
    [{ valueOf: () => 9 }, 33],
    [10n, 12],
    [Symbol.iterator, 60],
  ]) {
    try {
      const digest = new Digest(start);
      for (let block = 0; block < 12; block++)
        digest.update(
          Array.from({ length: 16 }, (_, i) => Math.imul(i + block, 0x9e3779b1) >>> 0),
          odd,
          block === 7 ? at : -1,
        );
      out.push(digest.h.join(" "));
    } catch (error) {
      out.push(error.name);
    }
  }
}
console.log(out.join("\n"));
