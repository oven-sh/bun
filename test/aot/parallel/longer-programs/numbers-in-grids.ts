// A program that runs for a while: matrices, cells and a Fourier transform.
const n = 130;
const make = (f: (y: number, x: number) => number) =>
  Float64Array.from({ length: n * n }, (_, i) => f((i / n) | 0, i % n));
function multiply(a: Float64Array, b: Float64Array) {
  const c = new Float64Array(n * n);
  for (let y = 0; y < n; y++)
    for (let k = 0; k < n; k++) {
      const v = a[y * n + k];
      for (let x = 0; x < n; x++) c[y * n + x] += v * b[k * n + x];
    }
  return c;
}
const a = make((y, x) => ((y * 3 + x) % 7) - 3),
  b = make((y, x) => (y === x ? 2 : (x % 5) / 8));
let c = a;
for (let i = 0; i < 4; i++) c = multiply(c, b).map(v => v % 1000);
console.log(c.reduce((s, v) => s + v, 0).toFixed(6), c[n + 1].toFixed(6));
let grid: number[][] = Array.from({ length: 60 }, (_, y) =>
  Array.from({ length: 60 }, (_, x) => ((x * y + x) % 3 === 0 ? 1 : 0)),
);
for (let turn = 0; turn < 40; turn++)
  grid = grid.map((row, y) =>
    row.map((cell, x) => {
      let k = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) if (dx || dy) k += grid[(y + dy + 60) % 60][(x + dx + 60) % 60];
      return k === 3 || (k === 2 && cell) ? 1 : 0;
    }),
  );
console.log(grid.reduce((s, r) => s + r.reduce((p, q) => p + q, 0), 0));
function fft(re: number[], im: number[]): [number[], number[]] {
  const n = re.length;
  if (n === 1) return [re, im];
  const [er, ei] = fft(
      re.filter((_, i) => i % 2 === 0),
      im.filter((_, i) => i % 2 === 0),
    ),
    [or, oi] = fft(
      re.filter((_, i) => i % 2),
      im.filter((_, i) => i % 2),
    );
  const r = new Array(n),
    m = new Array(n);
  for (let k = 0; k < n / 2; k++) {
    const t = (-2 * Math.PI * k) / n,
      cr = Math.cos(t),
      ci = Math.sin(t),
      pr = or[k] * cr - oi[k] * ci,
      pi = or[k] * ci + oi[k] * cr;
    r[k] = er[k] + pr;
    m[k] = ei[k] + pi;
    r[k + n / 2] = er[k] - pr;
    m[k + n / 2] = ei[k] - pi;
  }
  return [r, m];
}
const [re, im] = fft(
  Array.from({ length: 4096 }, (_, i) => Math.sin(i / 10) + (i % 7)),
  new Array(4096).fill(0),
);
console.log(re[65].toFixed(6), im[65].toFixed(6), Math.max(...re.slice(1).map(Math.abs)).toFixed(4));
