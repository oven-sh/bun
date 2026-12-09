import { measure } from "./harness.ts";

class Graph {
  readonly edges: u32[][] = [];
  private index: i32[] = [];
  private low: i32[] = [];
  private isOpen: boolean[] = [];
  private open: u32[] = [];
  private calls: u32[] = [];
  private next: u32[] = [];
  private counter: i32 = 0;
  found = 0;

  private enter(v: u32): void {
    this.index[v] = this.low[v] = this.counter++;
    this.open.push(v);
    this.isOpen[v] = true;
    this.calls.push(v);
  }

  private visit(root: u32): void {
    for (this.enter(root); this.calls.length > 0; ) {
      const v = this.calls[this.calls.length - 1];
      if (this.next[v] < this.edges[v].length) {
        const w = this.edges[v][this.next[v]++];
        if (this.index[w] < 0) this.enter(w);
        else if (this.isOpen[w]) this.low[v] = Math.min(this.low[v], this.index[w]);
        continue;
      }
      this.calls.pop();
      if (this.calls.length > 0) this.low[this.calls[this.calls.length - 1]] = Math.min(this.low[this.calls[this.calls.length - 1]], this.low[v]);
      if (this.low[v] !== this.index[v]) continue;
      while (this.open.length > 0 && this.index[this.open[this.open.length - 1]] >= this.index[v]) this.isOpen[this.open.pop()!] = false;
      this.found++;
    }
  }

  run(): int {
    this.index = this.edges.map<i32>(() => -1);
    this.low = this.edges.map<i32>(() => 0);
    this.isOpen = this.edges.map(() => false);
    this.next = this.edges.map<u32>(() => 0);
    this.counter = this.found = 0;
    for (let v = 0; v < this.edges.length; v++) if (this.index[v] < 0) this.visit(v);
    return this.found;
  }
}

const g = new Graph(), n = 20000;
let x: i32 = 1;
for (let v = 0; v < n; v++) {
  const to: u32[] = [];
  for (let k = 0; k < 3; k++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    if ((x & 0x30000) !== 0) to.push((v + n - 20 + ((x >>> 20) & 63)) % n);
  }
  g.edges.push(to);
}
measure(8, () => {
  let sum = 0;
  for (let round = 0; round < 40; round++) sum += g.run();
  return sum;
});
