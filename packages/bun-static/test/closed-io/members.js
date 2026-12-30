// Reads of objects of the engine, whose members and prototypes change at random. Takes a seed and a count.
const { runInNewContext } = require("node:vm");
// This runs it in the main realm of the engine, and leaves the program closed.
const evaluate = text => runInNewContext("(o, text) => o.get.constructor(text)()")(new Headers(), "return " + text);
let seed = +process.argv[2];
const random = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const pick = list => list[random(list.length)];
const count = +process.argv[3];

const script = evaluate(
  `(() => {
    const chain = (o, length) => (length ? [o, ...chain(Object.create(o), length - 1)] : [o]);
    class Inner extends Request {}
    class Outer extends Inner {}
    let all, calls = 0;
    const define = (o, key, descriptor) => Reflect.defineProperty(o, key, { configurable: true, ...descriptor });
    return {
      start() {
        all = [...chain({}, 4), ...chain(new Proxy({}, { get: (_, key) => key + calls++ }), 1), Object.create(null),
          new Request("http://a/"), new Outer("http://b/"), Inner.prototype, Outer.prototype, Object.create(Request.prototype),
          new Response(""), new Error("e"), function named() {}, [1], new Uint8Array(2), new AbortController().signal];
        return all.length;
      },
      at: n => all[n],
      change(n, key, how, other) {
        const [o, id] = [all[n], calls++];
        if (how === 0) define(o, key, { value: id });
        if (how === 1) define(o, key, { value: () => id });
        if (how === 2) define(o, key, { get() { return all.indexOf(this) + " " + id + " " + calls++; } });
        if (how === 3) define(o, key, { get() { throw new RangeError(id); } });
        if (how === 4) define(o, key, { get: undefined, set() {} });
        if (how === 5) Reflect.deleteProperty(o, key);
        if (how === 6 && other < n && !ArrayBuffer.isView(o)) Reflect.setPrototypeOf(o, all[other]);
        if (how === 7) for (let k = 0; k < 200; k++) define(o, "k" + k, { value: k });
      },
    };
  })()`,
);
const KEYS = ["a", "url", "method", "status", "length", "name", "aborted", "0"];
function read(o, n) {
  try {
    const x = n === 0 ? o.a : n === 1 ? o.url : n === 2 ? o.method : n === 3 ? o.status : o[KEYS[n]];
    return typeof x === "function" ? "function " + x() : x;
  } catch (error) {
    return error.name;
  }
}
let size = 0;
for (let n = 0; n < count; n++) {
  if (n % 40 === 0) size = script.start();
  const key = random(KEYS.length);
  const readAll = () => Array.from({ length: size }, (_, at) => String(read(script.at(at), key))).join();
  const before = readAll() + readAll();
  try {
    script.change(random(size), KEYS[key], random(8), random(size));
  } catch {}
  console.log(n, before, readAll());
}
