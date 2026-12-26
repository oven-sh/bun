// Clones of random objects whose getters change any of them.
import { createSecretKey } from "node:crypto";
import { deserialize, serialize } from "node:v8";
import { markAsUncloneable, MessageChannel, receiveMessageOnPort } from "node:worker_threads";
import { numbersFrom } from "./random.mjs";

/** With 1, some members are such that only the engine can clone them. With 2, it makes some of the objects too. */
const [way, oddity] = [process.argv[2], +process.argv[3]];
let below, engineFunctions;
const engine = () =>
  (engineFunctions ??= new Function(
    "/* bun:jsc */ return { clone: x => structuredClone({ x }).x, make: n => [{}, [], new Map(), new Set()][n] }",
  )());
const ways = {
  clone: x => structuredClone(x),
  serialize: x => deserialize(serialize(x)),
  engine: x => engine().clone(x),
  transfer(x) {
    const buffer = new ArrayBuffer(below(2) ? 4 : 70000);
    const [view, copy, moved] = structuredClone([new Uint8Array(buffer), x, buffer], { transfer: [buffer] });
    return [copy, buffer.detached, view.buffer === moved, moved.byteLength];
  },
  port(x) {
    const [outer, inner] = [new MessageChannel(), new MessageChannel()];
    try {
      outer.port1.postMessage([x, inner.port1], [inner.port1]);
      const [copy, port] = receiveMessageOnPort(outer.port2).message;
      inner.port2.postMessage(5);
      return [copy, receiveMessageOnPort(port)];
    } finally {
      (outer.port1.close(), inner.port2.close());
    }
  },
};
function show(x, seen = new Map()) {
  if (Object(x) !== x) return String(x);
  if (seen.has(x)) return `#${seen.get(x)}`;
  seen.set(x, seen.size);
  const entries = x instanceof Map || x instanceof Set ? [...x.entries()].flat().map(item => show(item, seen)) : "";
  const members = Object.keys(x).map(key => `${key}:${show(x[key], seen)}`);
  return `${x.constructor.name}${x.length ?? x.message ?? ""}<${entries}>{${members}}`;
}
const NAMES = [..."abc1", "long".repeat(64), "語".repeat(128)];
function scene() {
  const [objects, calls] = [[], []];
  let count = 0;
  const keyFor = o => (Array.isArray(o) && below(4) ? (below(9) ? below(7) : below(4) * 100000) : NAMES[below(6)]);
  function add(o, depth) {
    const [key, id] = [keyFor(o), count++];
    function get() {
      calls.push(id);
      for (let n = below(3); n--;) change(objects[below(objects.length)]);
      return make(depth - 1);
    }
    const define = d => Object.defineProperty(o, key, { enumerable: !!below(12), configurable: true, ...d });
    if (o instanceof Map && below(5)) o.set(below(4) ? key : make(depth - 1), make(depth - 1));
    else if (o instanceof Set && below(5)) o.add(make(depth - 1));
    else define(depth > 0 && !below(4) ? { get } : { value: make(depth - 1), writable: true });
  }
  function change(o) {
    const kind = below(6);
    if (kind < 3) add(o, 0);
    else if (kind < 5) o.delete ? o.delete([...o.keys()][below(3)]) : delete o[keyFor(o)];
    else if (Array.isArray(o)) o.length = below(5);
    else o.clear?.();
  }
  function make(depth) {
    const kind = below(30);
    if (kind === 0 && objects.length) return objects[below(objects.length)];
    if (kind === 1) return new Uint8Array(1);
    if (kind === 2) return new Error("error");
    if (kind === 3 && oddity) {
      if (way === "serialize" || !below(3)) return { [Symbol.toStringTag]: "Tagged", a: make(depth - 1) };
      return below(2) ? new SharedArrayBuffer(1) : createSecretKey("a", "utf8");
    }
    if (depth <= 0 || kind < 9) return below(2) ? count++ : `text${count++}`;
    const type = below(6) % 4;
    const o = oddity > 1 && !below(4) ? engine().make(type) : [{}, [], new Map(), new Set()][type];
    objects.push(o);
    if (Array.isArray(o) && below(2)) for (let n = 0; n < 5; n++) o.push(make(depth - 1));
    for (let n = below(5); n--;) add(o, depth);
    if (oddity > 1 && !below(60)) markAsUncloneable(o);
    return o;
  }
  const x = make(3);
  try {
    console.log(show(ways[way](x)), calls.join());
  } catch (error) {
    console.log(error.name, calls.join());
  }
}
for (let seed = 0; seed < 600; seed++) ((below = numbersFrom(seed)), scene());
