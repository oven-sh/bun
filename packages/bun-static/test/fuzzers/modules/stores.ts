// One module owns an object, another changes it while it loads, and a third reads it in a declaration.
// All of them keep to the rule of --sealed, so the build has to notice each change.

import type { Files, Random, Subject } from "./common";
import { together } from "./states";

/** How it is made, read and changed. @ is the object, and # a number. */
const KINDS = [
  ["{ n: 1 }", "@.n", "@.n = #", "@.n++", "delete @.n", "[@.n] = [#]", "Object.assign(@, { n: # })"],
  ["{ a: 1, b: 1 }", "Object.keys(@)", "(delete @.a, @.a = 1)", 'Object.defineProperty(@, "a", { enumerable: false })'],
  ["{}", "Object.isExtensible(@)", "Object.seal(@)", "Object.preventExtensions(@)"],
  ["{ 5: 1 }", "@[5]", "@[5] = #"],
  ["{ [Symbol.iterator]: 1 }", "@[Symbol.iterator]", "@[Symbol.iterator] = #"],
  ["{ s: Symbol('a') }", "@.s.description", "@.s = Symbol(#)"],
  ["{ n: 0 }", "1 / @.n", "@.n = -0"],
  ["{ n: 1n }", "@.n", "@.n = #n"],
  ["Object.fromEntries(Array.from({ length: 300 }, (_, n) => ['k' + n, 1]))", "@.k200", "@.k200 = #", "delete @.k200"],
  ["Object.create({ n: 1 })", "@.n", "@.n = #", "@.__proto__.n = #", "Object.setPrototypeOf(@, null)"],
  ["[1]", "@", "@[0] = #", "@.length = #", "@.push(#)", "@.pop()"],
  ["[1]", "@.n", "@.n = #"],
  ["[1]", "Object.isFrozen(@)", "Object.freeze(@)"],
  ["Object.assign([], { 1e8: 1 })", "[@[1e8], @.length]", "@[1e8] = #", "@.length = 2e8"],
  ["(function () { return arguments; })(1)", "@[0]", "@[0] = #"],
  ["new Map([[1, 1], [0, 0]])", "[...@]", "@.set(1, #)", "@.delete(1)", "@.clear()", "(@.delete(1), @.set(1, 1))"],
  ["new Map()", "@.n", "@.n = #"],
  ["new Set([1])", "[...@]", "@.add(#)", "@.delete(1)"],
  ["new WeakMap([[Math, 1]])", "@.get(Math)", "@.set(Math, #)", "@.delete(Math)"],
  ["new WeakSet()", "@.has(Math)", "@.add(Math)"],
  ["new WeakMap([[Math, { n: 1 }]])", "@.get(Math).n", "@.get(Math).n = #"],
  ["(o => [new WeakRef(o), o])({ n: 1 })", "@[1].n", "@[0].deref().n = #"],
  ["new Uint8Array([1])", "@[0]", "@[0] = #", "@.fill(#)", "@.buffer.transfer()", "@.subarray(0)[0] = #"],
  ["new Float64Array([1])", "@[0]", "@[0] = #"],
  ["new BigInt64Array([1n])", "@[0]", "@[0] = #n"],
  ["new Float16Array([1])", "@[0]", "@[0] = #"],
  ["Buffer.from([1])", "@[0]", "@[0] = #", "@.writeInt8(#)"],
  ["new ArrayBuffer(1, { maxByteLength: 9 })", "new Int8Array(@)", "@.resize(#)", "new Int8Array(@)[0] = #"],
  ["new DataView(new ArrayBuffer(1))", "@.getInt8(0)", "@.setInt8(0, #)"],
  ["/a/g", "[@.lastIndex, @.n, @]", "@.lastIndex = #", "@.n = #", '@.test("a")'],
  ["new Date(1)", "+@", "@.setTime(#)"],
  ["Object(1)", "@.n", "@.n = #"],
  ["(n => by => (n += by))(1)", "@(0)", "@(#)"],
  ["function (by) { return (this.n += by); }.bind({ n: 1 })", "@(0)", "@(#)"],
  ["function () {}", "[@.n, @.prototype.n]", "@.n = #", "@.prototype.n = #", "@.prototype = { n: # }"],
  ["class { static n = 1; m() {} }", "[@.n, typeof new (@)().m]", "@.n = #", "@.prototype.m = #"],
  ["class { static #n = 1; static add(by) { return (this.#n += by); } }", "@.add(0)", "@.add(#)"],
  ["new (class { #n = 1; get n() { return this.#n; } set n(x) { this.#n = x; } })()", "@.n", "@.n = #"],
  ["new (class extends Map { m() { return 1; } })()", "@.m()", "@.constructor.prototype.m = () => #"],
  ["new Proxy({ n: 1 }, {})", "@.n", "@.n = #"],
  ["Proxy.revocable({ n: 1 }, {})", "(() => { try { return @.proxy.n; } catch {} })()", "@.revoke()"],
  ["(function* (n) { for (;;) yield n++; })(1)", "@.next().value", "@.next()", "@.return()"],
  ["(function* () { yield 1; yield 2; yield 3; })()", "@.next().value", "@.next()"],
  ["[1, 2, 3].values().map(n => n)", "@.next().value", "@.next()"],
  ["new Set([1, 2, 3]).keys()", "@.next().value", "@.next()"],
  ['"abc".matchAll(/./g)', "@.next().value", "@.next()"],
  ['"abc"[Symbol.iterator]()', "@.next().value", "@.next()"],
  ["Promise.withResolvers()", "Bun.peek.status(@.promise)", "@.resolve(#)"],
  ["new DisposableStack()", "@.disposed", "@.dispose()"],
  ['new URL("http://a/1")', "@", "@.pathname = #", '@.searchParams.set("a", #)'],
  ['new URLSearchParams("a=1")', "@", '@.set("a", #)'],
  ["new Headers({ a: 1 })", '@.get("a")', '@.set("a", #)'],
  ["new AbortController()", "@.signal.aborted", "@.abort(#)"],
  ["new TextDecoder()", "@.decode().length", "@.decode(new Uint8Array([226]), { stream: true })"],
  ["new EventEmitter()", '[@.listenerCount("a"), @.getMaxListeners()]', '@.on("a", isNaN)', "@.setMaxListeners(#)"],
  ["new StringDecoder()", "@.end().length", "@.write(Buffer.from([226]))"],
  ['createHash("md5")', '@.copy().digest("hex")', '@.update("#")'],
];
const IMPORTS = { EventEmitter: "events", StringDecoder: "string_decoder", createHash: "crypto" };
/** How the owner keeps it, and the way to it. */
const HOLDERS = [
  ["export const o = @;", "o"],
  ["export const o = @;", "o"],
  ["export let o; o = @;", "o"],
  ["export const { o } = { o: @ };", "o"],
  ["export const o = { inner: [@] };", "o.inner[0]"],
  ["export const o = {}; o.inner = @;", "o.inner"],
  ["export const o = new Map([[0, @]]);", "o.get(0)"],
  ["export class o { static inner = @; }", "o.inner"],
  ["const kept = @; export function o() { return kept; }", "o()"],
  ["export const o = (kept => () => kept)(@);", "o()"],
  ["let kept; export const o = () => (kept ??= @);", "o()"],
  ["export const o = (kept => () => (kept ??= @))();", "o()"],
  ["export function o() {} o.inner = @;", "o.inner"],
];
const STATEMENTS = ["@;", "@;", "try { @; } finally {}", "for (const _ of [0]) @;", "(() => { @; })();"];
const STORES = [
  "export const done = [@].length;",
  "export default [@].length;",
  "export const own = {}; own.done = [@].length;",
];
const CALLS = [
  "function f() { @; } export const done = f();",
  "export class C { static { @; } }",
  "class C { done = [@].length; } export const done = new C();",
  "export const done = [0].map(() => void (@));",
  "export const { done } = { get done() { @; } };",
];

function program(r: Random): Files {
  const [[make, read, ...changes], [holder, way]] = [r.pick(KINDS), r.pick(HOLDERS)];
  // See "Starting from the build's memory" in README.md.
  if (make === "function () {}" && holder.startsWith("const kept")) return program(r);
  if (holder.startsWith("export function") && /ArrayBuffer\(1,|BigInt64|Float16|createHash|AbortC|Headers/.test(make))
    return program(r);
  const fill = (text: string, by: string, n = 0) => text.replaceAll("#", `${n}`).replaceAll("@", () => by);
  const [change, undoes, alias] = [r.pick(changes), r.chance(0.4), r.chance(0.3)];
  // A declaration does not undo a change at run time.
  const isStore = /^\[?@[\w.[\]]+ = /.test(change);
  const forms = [...STATEMENTS, ...(undoes ? [] : [...STORES, ...CALLS])];
  const isOwn = undoes && r.chance(0.25);
  const changing = `${alias ? `export const mine = [${way}];` : ""} ${fill(r.pick(forms), fill(change, alias ? "mine[0]" : way, undoes ? 1 : 2))}`;
  const [head, shown] = ['import { o } from "./a.mjs";', `[${fill(read, way)}].join()`];
  const imports = Object.entries(IMPORTS).filter(([name]) => make.includes(name));
  const steps = undoes
    ? ["a.change()", "await b()"]
    : r.pick([
        ["a.read()", "await b()"],
        ["process.env.TRAINING && await b()"],
        ...(alias
          ? []
          : [
              ["await b()", "await c()"],
              ["await c()", "await b()"],
            ]),
      ]);
  return {
    "main.mjs": `import * as a from "./a.mjs";
      const b = () => import("./b.mjs").then(Object.keys), c = () => import("./c.mjs").then(c => c.seen);
      (async () => console.log([${steps}, a.read()].join(" ")))();`,
    "a.mjs": `${imports.map(([name, module]) => `import { ${name} } from "node:${module}";`)}
      ${fill(holder, make)}
      export const read = () => ${shown}, change = () => void (${fill(change, way, 3)});
      ${isOwn && isStore && !alias ? `export const changed = process.argv.length && change(); ${changing}` : ""}`,
    "b.mjs": `${head} ${isOwn ? "" : changing} export {};`,
    "c.mjs": `${head} export const seen = ${shown};`,
    ...(isOwn && { "main.mjs": 'import { read } from "./a.mjs"; console.log(read());' }),
  };
}

export const stores = (r: Random): Subject =>
  r.chance(0.6)
    ? { ...together(r.times(200, 200, () => program(r))), isIrreducible: true }
    : { cases: [program(r)], modes: ["closed", "open", "linked", "sealed"], isIrreducible: true };
