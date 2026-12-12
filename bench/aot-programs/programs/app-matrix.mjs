import { rand, file, start, done } from "../harness.mjs";
const zeros = (r, c) => Array.from({ length: r }, () => new Array(c).fill(0));
class Layer {
  constructor(n, m) {
    this.w = zeros(m, n).map(r => r.map(() => rand(200) / 1000 - 0.1));
    this.b = new Array(m).fill(0);
  }
  forward(x) {
    this.x = x;
    return (this.y = this.w.map((row, j) => {
      let s = this.b[j];
      for (let i = 0; i < x.length; i++) s += row[i] * x[i];
      return 1 / (1 + Math.exp(-s));
    }));
  }
  backward(g) {
    const out = new Array(this.x.length).fill(0);
    for (let j = 0; j < g.length; j++) {
      const d = g[j] * this.y[j] * (1 - this.y[j]);
      this.b[j] -= 0.1 * d;
      for (let i = 0; i < out.length; i++) {
        out[i] += d * this.w[j][i];
        this.w[j][i] -= 0.1 * d * this.x[i];
      }
    }
    return out;
  }
}
function lcs(a, b) {
  const t = zeros(a.length + 1, b.length + 1);
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      t[i][j] = a[i - 1] === b[j - 1] ? t[i - 1][j - 1] + 1 : Math.max(t[i - 1][j], t[i][j - 1]);
  return t[a.length][b.length];
}
const net = [new Layer(64, 48), new Layer(48, 32), new Layer(32, 10)],
  samples = zeros(500, 64).map(r => r.map(() => rand(100) / 100)),
  code = file("data/code.js");
start();
let sum = 0;
for (let e = 0; e < 50; e++)
  samples.forEach((x, k) => {
    const g = net.reduce((v, l) => l.forward(v), x).map((v, j) => v - (j === k % 10 ? 1 : 0));
    sum += Math.abs(g[0]);
    net.reduceRight((v, l) => l.backward(v), g);
  });
for (let i = 0; i < 60; i++) sum += lcs(code.substr(i * 1000, 1000), code.substr(i * 1000 + 700, 1000));
done(sum.toFixed(3));
