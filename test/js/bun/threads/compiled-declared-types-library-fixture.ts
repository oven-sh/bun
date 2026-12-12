// The library and `await` have tests of their own for what an object lacks. Here they meet a class with a typed field.
import { Readable, Writable } from "node:stream";

class Leaf {
  weight = 7;
}
class Source extends Readable {
  leaf: Leaf = new Leaf();
  _read() {
    this.push(String(this.leaf.weight));
    this.push(null);
  }
}
class Sink extends Writable {
  leaf: Leaf = new Leaf();
  _write(chunk: Buffer, _: string, done: () => void) {
    seen.add(`${chunk} ${this.leaf.weight}`);
    done();
  }
}
class Result {
  leaf: Leaf = new Leaf();
}

const seen = new Set<string>();
const state = new Int32Array(new SharedArrayBuffer(8));
const other = new Thread(() => {
  Atomics.store(state, 0, 1);
  while (!Atomics.load(state, 1));
});
while (!Atomics.load(state, 0));

const breakType = (holder: any) => (holder[JSON.parse('"leaf"')] = JSON.parse('{ "weight": 8 }'));
async function finish(result: Result) {
  return result;
}

try {
  for (let i = 0; i < 200; i++) {
    const [source, sink, result] = [new Source(), new Sink(), new Result()];
    if (i & 1) [source, sink, result].forEach(breakType);
    await new Promise(resolve => source.pipe(sink).on("finish", resolve));
    seen.add(String((await finish(await result)).leaf.weight));
  }
} finally {
  Atomics.store(state, 1, 1);
  other.join();
}
console.log([...seen].join());
