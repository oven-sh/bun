import { once } from "node:events";
import { inspect } from "node:util";
import { deserialize, serialize } from "node:v8";
import { receiveMessageOnPort, Worker } from "node:worker_threads";

const worker = new Worker(new URL("./echo.js", import.meta.url));
const echo = (...args) => (worker.postMessage(...args), new Promise(resolve => worker.once("message", resolve)));

/** With a number for each object, so that it shows which are the same. */
function describe(x, seen = new Map()) {
  if (Object(x) !== x) return typeof x === "string" && x.length > 50 ? `${x.length} ${Bun.hash(x)}` : inspect(x);
  if (seen.has(x)) return `#${seen.get(x)}`;
  seen.set(x, seen.size);
  const parts = [Object.getPrototypeOf(x).constructor.name, Object.isExtensible(x)];
  if (x instanceof Error || x instanceof RegExp) return parts + x;
  if (x instanceof Map || x instanceof Set) x.forEach((...[a, b]) => parts.push(describe(a, seen), describe(b, seen)));
  else if (ArrayBuffer.isView(x)) parts.push(x.byteOffset, x.byteLength, describe(x.buffer, seen));
  else if (x.byteLength >= 0) parts.push(new Uint8Array(x).join(), x.maxByteLength);
  else if (typeof x.valueOf === "function" && x.valueOf() !== x) parts.push(inspect(x.valueOf()));
  for (const [key, { value, ...flags }] of Object.entries(Object.getOwnPropertyDescriptors(x)))
    parts.push(`${key} ${Object.values(flags).map(Number).join("")}: ${describe(value, seen)}`);
  return `{${parts}}`;
}

class Point {
  x = 1;
  y = [2];
  get z() {
    throw new Error("inherited");
  }
}
class Secret {
  #kept = 1;
  shown = this.#kept;
}
const range = (length, f) => Array.from({ length }, (_, n) => f(n));
const twice = x => [x, { x }, new Map([[x, x]])];
const nested = depth => (depth ? { inner: [nested(depth - 1)] } : 0);
const overlapping = (buffer, ...kinds) => kinds.map(C => new C(buffer, 8, 1));
const bytes = () => Uint8Array.from(range(24, n => n)).buffer;
const MESSAGES = {
  primitives: () => [undefined, null, true, false, 0, -0, NaN, 1.5, 2 ** 53, "", "é", "あ\ud800", 0n, -(2n ** 70n)],
  numbers: () => [range(20, n => n), range(20, n => n / 2), range(20, n => [NaN, -0, 2 ** 31][n % 3]), [], [1]],
  rows: () => range(30, id => ({ id, name: `row ${id}`, tags: ["a", id], at: { x: id / 3 }, none: {} })),
  names: () => JSON.parse('[{"__proto__":{},"constructor":1},{"length":2,"":3,"$$id":4,"$$time":5,"valueOf":6}]'),
  unspelled: () => range(5, n => ({ [btoa("unspelled")]: n, [btoa(n)]: n })),
  indices: () => [{ 5: "a", b: [1], 0: { 1e9: 1, 4294967294: 2, 4294967295: 3, "-1": 4, 1.5: 5 } }],
  wide: () => [7, 62, 63, 64, 65, 128, 130, 2000].map(count => Object.fromEntries(range(count, n => [`k${n}`, n]))),
  holes: () => [[1, , 3], Array(20), Object.assign([1], { extra: {} })],
  tables: () => [new Map(range(40, n => [n % 2 ? { n } : `${n}`, [n]])), new Set([1, NaN, "a", {}]), new Set()],
  decorated: () => [new Map([[1, 2]]), new Date(5), new Uint8Array(1)].map(o => Object.assign(o, { extra: 1 })),
  others: () => [new Date(1e12), new Date(NaN), /a/gi].flatMap(twice),
  boxes: () => [new RangeError("no"), Object(1), Object("ab"), Object(1n)].flatMap(twice),
  instances: () => [new Point(), new Secret(), { __proto__: null, a: 1 }, new (class extends Array {})(1, 2)],
  literals: () => [new Point(), { __proto__: null, a: 1 }, Object.freeze({ a: 1 }), { [Symbol()]: 1, a: 2 }],
  unlisted: () => Object.defineProperty({ a: 1 }, "b", { value: 2 }),
  repeats: () => [{}, [], [1.5], new Set(), "long".repeat(999), 2n ** 64n, new Int16Array(2)].flatMap(twice),
  cycles() {
    const o = { list: [], table: new Map() };
    return (o.list.push(o, o.list), o.table.set(o.table, o), (o.self = o));
  },
  deep: () => nested(200),
  getter() {
    const later = { n: 0 };
    return Object.defineProperty({ first: 0, later }, "first", { get: () => ++later.n });
  },
  views: () =>
    [Int8Array, Uint8ClampedArray, Uint16Array, Uint32Array, Float32Array, Float64Array].map(C => C.of(1, -2.5)),
  overlaps: () => [overlapping(bytes(), Uint8Array, Int32Array, Float64Array), bytes(), new ArrayBuffer(0)],
  rareViews: () => overlapping(bytes(), Uint8Array, DataView, BigInt64Array, Float16Array),
  shared: () => overlapping(new SharedArrayBuffer(16), Uint8Array, Int32Array),
  resizable: () => overlapping(new ArrayBuffer(16, { maxByteLength: 32 }), Uint8Array, Int32Array),
  buffer: () => Buffer.alloc(3, 7),
  date: () => new Date(7),
  function: () => ({ f() {} }),
  symbol: () => [Symbol()],
  proxy: () => [new Proxy({}, {})],
  promise: () => [Promise.resolve()],
  weak: () => [new WeakMap()],
  address: () => [new URL("http://a/")],
  headers: () => [new Headers()],
  builtin: () => [Math],
};
for (const copy of [echo, echo, x => deserialize(serialize(x))])
  for (const [name, make] of Object.entries(MESSAGES))
    try {
      console.log(name, describe(await copy(make())));
    } catch (error) {
      console.log(name, `${error}`);
    }

for (const optionsFor of [list => list, transfer => ({ transfer })]) {
  const view = Float64Array.of(1, 2);
  const moved = [view.buffer];
  console.log(describe(await echo({ view, moved }, optionsFor(moved))), view.length, moved[0].detached);
}

// Each listener gets the same object, however late.
const seen = [];
worker.once("message", x => (x.list.push(2), seen.push(x)));
const last = once(worker, "message");
seen.push(await echo({ list: [1] }));
(await echo({}), Bun.gc(true));
seen.push((await last)[0], (await last)[0]);
console.log(new Set(seen));

const { port1, port2 } = new MessageChannel();
const [port] = (await echo({ moved: [port2] }, [port2])).moved;
port1.postMessage({ a: [1] });
const taken = receiveMessageOnPort(port);
console.log(taken.message === taken.message, taken);
port1.postMessage({ a: [2] });
const event = await new Promise(resolve => (port.onmessage = resolve));
(event.data.a.push(3), Bun.gc(true), port.close());
console.log(event.data === event.data, event.data);

await worker.terminate();
