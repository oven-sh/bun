// Each step of a stream comes in the same job as in Bun.
import { checkpoint, log } from "./common.js";

async function trace(f) {
  let job = 0;
  const events = [];
  const note = name => async x => void events.push(`${job} ${name} ${typeof x === "object" ? "" : x}`);
  f(note).then(note("fulfilled"), note("rejected"));
  for (; job < 60; job++) await 0;
  log(...events);
}
const sink = note => new WritableStream({ write: note("write"), close: note("close"), abort: note("abort") });
const transform = note => new TransformStream({ transform: note("transform"), flush: note("flush") });
await trace(note => new ReadableStream({ cancel: note("cancel") }).cancel());
await trace(note => sink(note).abort());
await trace(() => ReadableStream.from([1]).cancel());
checkpoint();
await trace(note => ReadableStream.from([1, Promise.resolve(2)]).pipeTo(sink(note)));
await trace(note => ReadableStream.from([1, 2]).pipeThrough(transform(note)).pipeTo(sink(note)));
await trace(note =>
  new ReadableStream({ pull: c => (c.enqueue(1), c.error(2)) }, { highWaterMark: 0 }).pipeTo(sink(note)),
);
await trace(note => {
  const iterator = new ReadableStream({ pull: c => c.enqueue(1), cancel: note("cancel") }).values();
  (iterator.next().then(note("first")), iterator.next().then(note("second")));
  return iterator.return();
});
await trace(note => {
  function* values() {
    try {
      yield Promise.reject(1);
    } finally {
      note("finally")();
    }
  }
  return ReadableStream.from(values()).pipeTo(sink(note));
});
