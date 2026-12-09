// Products that are computed in halves. The profile is only of the first part.
const out = [];
const late = n => n > 100;
let seed = 7;
const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 1;
const variant = (half, digit, l, c, w) => new Function("a", "i", "x", "w", "j", "c", "n", `
  const xl = x & ${2 ** half - 1}, xh = x >> ${half};
  let t = 0;
  while (--n >= 0) {
    let l = a[i] & ${2 ** half - 1};
    const h = a[i++] >> ${half}, m = xh * l + h * xl;
    l = ${l ?? `xl * l + ((m & ${2 ** half - 1}) << ${half}) + w[j] + c`};
    c = ${c ?? `(l >> ${digit}) + (m >> ${half}) + xh * h`};
    w[j++] = ${w ?? `l & ${2 ** digit - 1}`};
  }
  return c + " " + i + " " + j + " " + n + " " + t;`);
const all = [
  [28, variant(14, 28)],
  [28, variant(14, 28, "w[j] + xl * l + ((m & 16383) << 14) + c"), Int32Array],
  [26, variant(13, 26, "w[j] + xl * l + ((m & 8191) << 13) + c"), Uint32Array],
  [30, variant(15, 30)],
  [26, variant(13, 26)],
  [16, variant(8, 16)],
  [28, variant(14, 28, "c + w[j] + ((m & 16383) << 14) + l * xl", "h * xh + (m >> 14) + (l >> 28)")],
  [28, variant(14, 28, "xl * l + ((m & 16383) << 14) + c")],
  [28, variant(14, 28, "xl * l + ((m & 16383) << 14) + w[j] + w[j] + c + 3")],
  [28, variant(14, 28, "xl * l + ((m & 16383) << 14) - w[j] + c")],
  [28, variant(14, 28, "xl * l + ((m & 8191) << 14) + w[j] + c")],
  [28, variant(14, 28, null, "(l >> 28) + (m >> 14)")],
  [28, variant(14, 28, null, "(l >> 28) + (m >> 13) + xh * h")],
  [28, variant(14, 28, null, "(l >> 27) + (m >> 14) + xh * h")],
  [28, variant(14, 28, null, "(l >>> 28) + (m >>> 14) + xh * h")],
  [28, variant(14, 28, null, null, "(t ^= l ^ m, l & 268435455)")],
  [28, variant(14, 28, null, "(a[i - 1] = l & 255, (l >> 28) + (m >> 14) + xh * h)")],
  [28, variant(14, 28, "(w[j + 1] = l, xl * l + ((m & 16383) << 14) + w[j] + c)")],
];
for (let round = 0; round < (process.env.DOUGH_PROFILE ? 100 : 900); round++) {
  for (const [bits, f, kind = Array] of all) {
    const odd = () => [2 ** bits - 1, 2 ** bits, 2 ** (bits + 1) - 1, 2 ** (bits + 1), 2 ** 29 - 1, 2 ** 29, 2 ** 30 - 1, 2 ** 30, 2 ** 31 - 1, -1, -(2 ** 31), 0, 0.5, "7", 2 ** 32][next() % 15];
    const usual = () => (late(round) && round & 1 ? 2 ** bits - 1 : next() % 2 ** bits);
    const some = rarely => (late(round) && next() % rarely === 0 ? odd() : usual());
    const a = kind.from({ length: 14 }, () => some(40)), w = late(round) && round % 9 === 0 ? a : kind.from({ length: 16 }, () => some(40));
    for (let i = 0; i < 9 && !late(round); i++) f(a, 1, some(6), w, 2, 0, 12);
    out.push(f(a, round % 3, some(6), w, round % 4, late(round) ? some(3) : 0, late(round) ? next() % 16 : 10) + " " + a + " " + w);
  }
}
console.log(out.join("\n"));
