class K {
  w: number[];
  a: number[][];
  constructor(a: number[][], w: number[]) {
    this.a = a;
    this.w = w;
  }
  run(n: number, k: number) {
    for (let i = 0; i < this.a.length; i++) for (let j = 0; j < n; j++) this.w[j] = k;
  }
}
const x = new K(JSON.parse("[[1],[2]]"), JSON.parse("[0.5,0.5]"));
x.run(JSON.parse("2") | 0, JSON.parse("1.5"));
console.log(x.w.join());
