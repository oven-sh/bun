import { parallelFor } from "./lib/parallel.mjs";
class World {
  constructor(n) {
    this.n = n;
    this.cells = Array.from({ length: n * n }, (_, i) => +((i * 7919) % 11 < 4));
    this.next = new Array(n * n).fill(0);
  }
  row(y) {
    for (let x = 1; x < this.n - 1; x++) {
      const i = y * this.n + x,
        c = this.cells,
        s = c[i - 1] + c[i + 1] + c[i - this.n] + c[i + this.n];
      this.next[i] = s === 2 || (s === 1 && c[i]) ? 1 : 0;
    }
  }
  step() {
    parallelFor(this.n - 2, y => this.row(y + 1));
    const t = this.cells;
    this.cells = this.next;
    this.next = t;
  }
}
const w = new World(1000);
for (let i = 0; i < 20; i++) w.step();
let alive = 0;
for (const c of w.cells) alive += c;
console.log(alive);
