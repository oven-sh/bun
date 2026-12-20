// node:stream.

import { PassThrough, promises, Readable, Transform, Writable } from "node:stream";
import { chunk, drain, record, repeat } from "./common.js";

class Counter extends Transform {
  count = 0;
  _transform(item, _, done) {
    (this.count++, this.push(item), done());
  }
}
await repeat(1500, async n => {
  const objectMode = n % 2 > 0;
  const items = Array.from({ length: 40 }, (_, k) => (objectMode ? record(k) : chunk(k)));
  const later = async function* (all) {
    yield* all;
  };
  const read = function () {
    this.push(items.pop() ?? null);
  };
  const write = (item, _, done) => (n % 3 ? done() : process.nextTick(done));
  await promises.pipeline(
    n % 3 ? Readable.from(n % 5 ? items : later(items), { objectMode }) : new Readable({ objectMode, read }),
    new Counter({ objectMode, highWaterMark: 8 }),
    n % 5 ? new PassThrough({ objectMode }) : later,
    new Transform({ objectMode, transform: (item, _, done) => done(null, item) }),
    n % 4 < 2 ? new Writable({ objectMode, write }) : drain,
  );
});
