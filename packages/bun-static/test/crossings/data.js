// Takes the path of generate.js, and a range of seeds.
import { serialize } from "bun:jsc";
import { readFileSync } from "node:fs";
import { STATUS_CODES } from "node:http";
import v8 from "node:v8";
import vm from "node:vm";
import { markAsUncloneable } from "node:worker_threads";
import generate from "./generate.js";

const [path, first, end] = process.argv.slice(2);
const source = "(" + readFileSync(path, "utf8").replace("export default", "") + ")";
const generators = [vm.runInThisContext(source), vm.runInNewContext(source)];
const inEngine = vm.runInThisContext("(f, data, date) => (date.setTime(9), f(data))");
// The bytes themselves depend on how an array keeps its numbers.
const describe = vm.runInThisContext(`(function describe(x, seen = new Map()) {
  if (Object(x) !== x) return Bun.inspect(x);
  if (seen.has(x)) return "#" + seen.get(x);
  seen.set(x, seen.size);
  const parts = (x instanceof Map || x instanceof Set ? [...x.entries()] : Object.entries(x)).flat();
  const head = Array.isArray(x) ? x.length : x instanceof Date ? x.getTime() : Object.getPrototypeOf(x).constructor.name;
  return head + "(" + parts.map(part => describe(part, seen)) + ")";
})`);
const raw = vm.runInThisContext("JSON.rawJSON('1e3')");
const parse = vm.runInThisContext("text => JSON.parse(text)");
const logged = [];
const log = what => void logged.push(what);
function show(name, f) {
  let result;
  try {
    result = f();
  } catch (error) {
    result = error.name;
  }
  if (typeof result === "object") result = describe(v8.deserialize(result));
  console.log(name, JSON.stringify(result?.length > 1e5 ? "" + Bun.hash(result) : result), logged.splice(0).join());
}

const CHANGES = [
  (o, key, value) => (o[key] = value),
  (o, key) => (o[key] = () => (log("method"), 2)),
  (o, key) => delete o[key],
  (o, key, value) => Object.defineProperty(o, key, { get: () => (log("getter"), value), enumerable: true }),
  (o, key, value) => Object.defineProperty(o, key, { value, enumerable: false }),
  (o, key, value) => Object.setPrototypeOf(o, value.constructor === Object ? value : null),
  o => Object.freeze(o),
];

for (let seed = +first; seed < +end; seed++) {
  const guests = () => [{ toJSON: () => (log("guest"), 1) }, { a: [1] }, [2], new Date(5), Buffer.from("ab"), raw];
  const theirs = (n = seed) => generators[n & 1](seed, [...guests(), generators[~n & 1](~seed, [], log)], log);
  const gap = [undefined, undefined, 2, "\t", "$&", "\n ", "☃"][seed % 7];
  show(seed + " JSON", () => JSON.stringify(theirs(), null, gap));
  show(seed + " inner JSON", () => JSON.stringify({ a: [theirs(), theirs(~seed)] }, null, gap));
  if (seed % 9 === 0) show(seed + " replaced", () => JSON.stringify(theirs(), (key, x) => (key === "a" ? 1 : x)));
  if (seed % 9 === 1) show(seed + " listed", () => JSON.stringify(theirs(), ["a", "0"]));
  // The parser gives a layout to objects with the keys of a literal in Bun's modules.
  const parsed = parse(
    JSON.stringify(Array.from({ length: 40 }, (_, id) => ({ value: { name: "x", type: "" + id } }))),
  );
  const change = CHANGES[seed % CHANGES.length];
  change(
    seed & 8 ? parsed[39] : parsed[39].value,
    ["name", "type", "other", "toJSON", 0][seed % 5],
    guests()[seed % 6],
  );
  show(seed + " parsed", () => JSON.stringify({ parsed }, null, gap).slice(-200));

  const date = new Date(1);
  const marked = { a: 1 };
  if (seed % 200 >= 150) markAsUncloneable(marked);
  const ours = () => generate(seed, [date, date, marked, Buffer.from("c"), generators[0](~seed, [date], log)], log);
  show(seed + " v8", () => v8.serialize(ours()));
  show(seed + " jsc", () => serialize(ours(), { binaryType: "nodebuffer" }));
  show(seed + " by the engine", () => inEngine(v8.serialize, [ours(), date], date));
  show(seed + " cloned", () => v8.serialize(inEngine(structuredClone, ours(), date)));
}

// Each of these is written in portions.
const rows = vm.runInNewContext(
  "Array.from({ length: 40000 }, (_, id) => ({ id, at: id % 9999 ? [new Date(id)] : new Map() }))",
);
show("long", () => JSON.stringify({ rows }, null, 1));
show("numbers", () => JSON.stringify(vm.runInThisContext("Array.from({ length: 1e5 }, (_, n) => n / 2)")));
for (const depth of [29990, 40010])
  show("deep", () => JSON.stringify(vm.runInNewContext("let o = {}; while (depth--) o = { o }; o", { depth })));

// No code may run while a portion is written, since that is a copy of a part of the list.
const meddlers = vm.runInThisContext(`[
  change => ({ get a() { change(); } }),
  change => Object.assign(JSON.parse('{ "value": 1 }'), { value: { toJSON: change } }),
  change => Object.assign(new (process.getBuiltinModule("url").Url)(), { query: { toJSON: change } }),
  change => Object.assign(new Date(0), { toISOString: change }),
].map(make => {
  const list = [new Map(), make(() => (list[2] = "new")), "old"];
  return list;
})`);
show("meddlers", () => JSON.stringify(meddlers));
show("result", () => JSON.stringify(vm.runInThisContext("({ toJSON: () => new Date(0) })")));
const cycle = "const a = { get b() { return (delete a.b, [a]); } }; a";
show("former cycle", () => JSON.stringify([[[[vm.runInNewContext(cycle)]]]]));
// The program has its own object for this one.
STATUS_CODES[200] = "Fine";
show("paired", () =>
  JSON.stringify(vm.runInThisContext("[process.getBuiltinModule('http').STATUS_CODES]")).slice(0, 120),
);

// Only the serializer gets a copy.
const spy = vm.runInThisContext(
  "(data, touch) => { const jsc = process.getBuiltinModule('bun:jsc'), { serialize } = jsc; jsc.serialize = (x, options) => (touch(x), (jsc.serialize = serialize)(x, options)); return process.getBuiltinModule('v8').serialize(data); }",
);
const data = { list: [1] };
show("touched", () => spy(data, x => (log(x === data), data.list.push(2))));

const context = vm.createContext();
const list = vm.runInContext("Object.setPrototypeOf([{ a: 1 }, 2, new Date(1)], Object.prototype)", context);
vm.runInContext("Array.prototype.toJSON = () => 'theirs'", context);
show("changed there", () => JSON.stringify([list, vm.runInContext("({ a: [] })", context)]));
BigInt.prototype.toJSON = () => "big";
show("changed here", () => JSON.stringify(vm.runInThisContext("[{ a: 1 }, { b: [1n] }]")));
