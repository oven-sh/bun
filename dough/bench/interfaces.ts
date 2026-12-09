import { measure } from "./harness.ts";

interface Sink {
  put(x: i32): void;
  total(): i32;
}
class Adder implements Sink {
  private sum: i32 = 0;
  put(x: i32): void { this.sum = (this.sum + x) | 0; }
  total(): i32 { return this.sum; }
}
class Mixer implements Sink {
  private hash: i32 = 17;
  put(x: i32): void { this.hash = Math.imul(this.hash ^ x, 16777619); }
  total(): i32 { return this.hash; }
}
class Highest implements Sink {
  private most: i32 = 0;
  put(x: i32): void { this.most = Math.max(this.most, x); }
  total(): i32 { return this.most; }
}
class Counter implements Sink {
  private readonly counts = new Int32Array(16);
  put(x: i32): void { this.counts[x & 15]++; }
  total(): i32 { return this.counts[3]; }
}
class Both implements Sink {
  constructor(private readonly a: Sink, private readonly b: Sink) {}
  put(x: i32): void { this.a.put(x); this.b.put(~x); }
  total(): i32 { return this.a.total() ^ this.b.total(); }
}

function feed(sink: Sink, from: i32, count: i32): void {
  for (let i = 0; i < count; i++) sink.put((from + i) | 0);
}

measure(8, () => {
  const sinks: Sink[] = [new Adder(), new Mixer(), new Highest(), new Counter(), new Both(new Adder(), new Both(new Mixer(), new Counter()))];
  for (let i = 0; i < 400000; i++) feed(sinks[i % 5], i, 40);
  return sinks.reduce<i32>((all, s) => all ^ s.total(), 0);
});
