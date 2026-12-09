// Namespaces that are handed about, `import.meta`, `super` and templates, in what runs often.
const fs = require("fs"), os = require("os"), path = require("path"), { mock } = require("bun:test"), { syncBuiltinESMExports } = require("module");
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "shown-")));
const files = {
  "a.mjs": `export let n = 1, late; export function f() { return 2; } export const k = 3; export default 4; export function swap(g) { f = g; } export function turn() { n++; } export function arrive(v) { late = v; } export * as inner from "./b.mjs"; export * from "./d.cjs";`,
  "b.mjs": `export const n = 10, k = 30; export const f = () => 20; export { n as "a name", k as "0" };`,
  "c.mjs": `import * as main from "./main.mjs"; const read = ns => ns.ten; export const seen = new Set(); for (let i = 0; i < 400; i++) try { seen.add(read(main)); } catch (e) { seen.add(e.name); } export const again = () => read(main);`,
  "d.cjs": `exports.n = 100; exports.k = 300; exports.f = () => 200; exports.gone = 5; exports.nothing = undefined; Object.defineProperty(exports, "g", { enumerable: true, get: () => 400 });`,
  "main.mjs": `import * as a from "./a.mjs"; import * as d from "./d.cjs"; import * as os from "node:os"; import * as fs from "node:fs"; import { inner } from "./a.mjs"; import { seen, again } from "./c.mjs";
    export const ten = 10; const names = ["n", "k", "default", "none"], below = Object.create(a), meta = import.meta;
    const use = ns => ns.n + ns.f() + ns.k, parts = ({ n, k, late = 0, none = 7 }) => n + k + late + none, by = (ns, i) => ns[names[i & 3]], has = (ns, i) => names[i & 3] in ns, fixed = ns => ns["n"];
    const sets = ns => { try { ns.n = 0; } catch (e) { return e.name; } }, ofMeta = m => [m.url, m.dir, m.file, m.extra];
    const one = i => [use(a), parts(a), by(a, i), has(a, i), fixed(a), a.inner.f(), inner.n, inner["a name"], inner[0], d.n, d.f(), d.gone, d.nothing, d.g, typeof d.default, a.gone, below.n, sets(a), a.__esModule, a[Symbol.toStringTag], a.then, a.toString, os.EOL, typeof os.hostname, typeof fs.promises, fs.extra, again()];
    const two = i => [use(i & 1 ? a : inner), parts(i & 1 ? d : inner), by(i & 4 ? d : inner, i)];
    const three = () => [import.meta.url, import.meta.dir, import.meta.dirname, import.meta.file, import.meta.path, import.meta.filename, import.meta.main, import.meta.extra, typeof import.meta.env, typeof import.meta.resolve, ofMeta(meta), Object.create(meta).url];
    export function round() { const all = new Set(); for (let i = 0; i < 600; i++) all.add(JSON.stringify([one(i), i > 400 ? two(i) : 0, three()])); return [...seen, ...all].join("\\n"); }
    export { meta }; export const { swap, turn, arrive } = a;`,
};
for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
function above() {
  const log = [];
  class A { m(x) { return "A" + x; } get g() { return "g" + this.v; } set s(x) { this.v = x; } get r() { return 1; } }
  Object.defineProperty(A.prototype, "fixed", { value: 1 });
  class B extends A { v = 0; get(k) { return super[k]; } call(k) { return super[k](1); } data(x) { super.v = x; return this.v; } added(x) { super.w = x; return this.w; } setter(x) { super.s = x; return this.v; } set(k, x) { super[k] = x; return this[k]; } refused(x) { super.r = x; } readOnly(x) { super.fixed = x; } more() { super.v += 1; return this.v; } }
  const loose = { __proto__: A.prototype, set(x) { super.r = x; super.fixed = x; super.v = x; return this.v; } }, tag = (s, ...v) => s, site = () => tag`a${1}\n${2}`, key = { toString: () => (log.push("key"), "m") };
  const attempt = f => { try { return f(); } catch (e) { return e.name; } };
  const one = (b, i) => [attempt(() => b.get("m")) === A.prototype.m, attempt(() => b.get("g")), attempt(() => b.get("none")), attempt(() => b.call("m")), attempt(() => b.call(key)), attempt(() => b.data(i & 1)), attempt(() => b.added(2)), attempt(() => b.setter(3)), attempt(() => b.set("x", 4)), attempt(() => b.refused(5)), attempt(() => b.readOnly(6)), attempt(() => b.more()), attempt(() => loose.set(7)), attempt(() => B.prototype.data.call(1, 2)), attempt(() => B.prototype.get.call("t", "g")),
    site() === site(), site().length, site()[1], site().raw[1], site()[3], Object.isFrozen(site())];
  const steps = [() => new B(), () => Object.freeze(new B()), () => Object.defineProperty(new B(), "v", { get: () => 8, set() { log.push("own"); }, configurable: true }), () => Object.defineProperty(new B(), "v", { value: 9, writable: false }), () => ((A.prototype.m = x => "other" + x), new B()), () => (Object.defineProperty(A.prototype, "v", { set(x) { log.push("v"); }, configurable: true }), new B()),
    () => (Object.defineProperty(A.prototype, "s", { set(x) { this.v = -x; } }), new B()), () => (Object.setPrototypeOf(B.prototype, new Proxy(A.prototype, { get: (t, k, r) => (log.push("get"), Reflect.get(t, k, r)), set: (t, k, v, r) => (log.push("set"), Reflect.set(t, k, v, r)) })), new B()), () => (Object.setPrototypeOf(B.prototype, null), Object.setPrototypeOf({ v: 0 }, B.prototype))];
  for (const step of steps) { const b = step(), all = new Set(); for (let i = 0; i < 300; i++) (log.length = 0), all.add(JSON.stringify(one(b, i)) + log.join()); console.log([...all].join("\n")); }
}
above();
(async () => {
  const m = await import(path.join(dir, "main.mjs"));
  const steps = [() => {}, () => m.swap(() => 21), () => m.turn(), () => m.arrive(40), () => ((os.EOL2 = 1), (fs.extra = 2), (os.hostname = 3), syncBuiltinESMExports()), () => (Object.prototype.extra = "one"), () => (Object.prototype.extra = "two"), () => delete Object.prototype.extra, () => (m.meta.url = "set"), () => (m.meta.url = "set again"), () => delete m.meta.url,
    () => Object.defineProperty(m.meta, "dir", { get: () => "got", configurable: true }), () => mock.module(path.join(dir, "d.cjs"), () => ({ n: 101, k: 301, f: () => 201, nothing: 6 })), () => mock.module(path.join(dir, "b.mjs"), () => ({ n: 11, k: 31, f: () => 22 })), () => Object.setPrototypeOf(m.meta, { url: "above", file: "above" }), () => Object.setPrototypeOf(m.meta, null)];
  for (const step of steps) step(), console.log(m.round().replaceAll(dir, "."));
  async function sum(l) { let s = 0; for await (const v of l) s += v; return s; }
  const made = [() => [1, Promise.resolve(2)], async function* () { yield 3; }, () => ({ [Symbol.asyncIterator]: () => ({ next: () => ({ done: true }) }) }), () => 1, () => ({ [Symbol.asyncIterator]: 1 })], all = new Set();
  for (let i = 0; i < 600; i++) all.add(await sum(made[i < 300 ? 0 : i % 5]()).catch(e => e.name + e.message));
  console.log([...all].join("\n"), require.main === module, Bun.main === __filename);
  fs.rmSync(dir, { recursive: true });
})();
