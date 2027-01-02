import assert from "node:assert";
import { EventEmitter, once } from "node:events";
import { below, pick, report } from "./random.js";
class Source extends EventEmitter {
  heard = [];
}
const source = new Source().setMaxListeners(0);
const symbol = Symbol("s");
const listeners = [0, 1, 2].map(id =>
  Object.assign(
    function (x, f) {
      this.heard.push([id, String(x), f?.id]);
    },
    { id },
  ),
);
for (let round = 0; round < 2000; round++) {
  const type = pick("a", "a", "b", "__proto__", symbol, "error", "newListener", "removeListener");
  const f = below(40) ? pick(...listeners) : 1;
  const steps = [
    () => source.on(type, f),
    () => source.once(type, f),
    () => source.prependListener(type, f),
    () => source.prependOnceListener(type, f),
    () => source.off(type, f),
    () => source.removeListener(type, f),
    () => (below(5) ? source.removeAllListeners(type) : source.removeAllListeners()),
    () => source.emit(type, pick(1, "x", { a: 1 }, new Error("e"))),
    () => source.emit(type),
    () => assert(below(2), "zero"),
  ];
  const n = below(steps.length);
  report([n, String(type)], () => [
    !!steps[n](),
    source.heard.splice(0),
    source.eventNames().map(String),
    source.listenerCount(type),
    source.listenerCount(type, listeners[0]),
    source.listeners(type).map(f => f.id),
  ]);
}
const later = once(source.removeAllListeners(), "z");
source.emit("z", 1);
console.log(await later, source instanceof EventEmitter, Object.keys(source));
