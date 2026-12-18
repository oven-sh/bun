// Programs in which only the parameters of waiting functions lead to weak targets. See "Idle parameters" in DESIGN.md.
// Each case has a shape of its own, for the compiler's proofs. The graph of waits.txt is for the collector.

import { readFileSync } from "node:fs";
import { join } from "node:path";

type Below = (limit: number) => number;
/** In all of these, N is a number of its own. What leads to X, and what has to be declared for it. */
const HOLDERS = [
  ["({ aN: X, n: 1 })"],
  ["[1, X]"],
  ["[...[X]]"],
  ["[X].map(x => ({ x }))"],
  ["[0].concat([X])"],
  ["[X].slice().reverse()"],
  ["[X].filter(Boolean).toSorted()"],
  ["[[[X]]].flat()"],
  ["[X].flatMap(x => [[x]])"],
  ["[1, X].splice(1)"],
  ["[1].with(0, X)"],
  ["new Array(2).fill(X)"],
  ["Array.from([X])"],
  ["Array.of(X)"],
  ["Object.values({ aN: X })"],
  ["Object.entries({ aN: X })"],
  ["Object.fromEntries([['k' + (i & 1), X]])"],
  ["Object.groupBy([X], () => 'k')"],
  ["Object.getOwnPropertyDescriptor({ a: X }, 'a')"],
  ["Object.setPrototypeOf({}, [X])"],
  ["new Map([[1, X]])"],
  ["new Set([X])"],
  ["hN({ b: 1, aN: X })", "const hN = ({ b, ...rest }) => rest;"],
  ["hN([1, X])", "const hN = ([b, ...rest]) => rest;"],
  ["hN(X)", "const hN = x => class { static #x = x; static get() { return this.#x; } };"],
  ["hN(X)", "function hN(x) { function F() {} return (F.prototype.x = x), new F(); }"],
  ["hN(X)", "function hN(x) { const a = []; return a.unshift(x), a; }"],
  ["hN(X)", "function hN(x) { const o = {}; return Reflect.set(o, 'x', x), o; }"],
  ["hN(X)", "function hN(x) { const m = new Map(); return m.getOrInsert(1, x), m; }"],
  ["hN(X)", "const wN = new WeakMap(); function hN(x) { const key = () => 1; return wN.getOrInsert(key, x), key; }"],
  ["({ ...{ aN: X } })"],
  ["({ ['k' + (i & 3)]: X })"],
  ["({ [sN]: X })", "const sN = Symbol();"],
  ["Object.assign({}, { aN: X })"],
  ["Object.freeze({ aN: X })"],
  ["Object.create({ aN: X })"],
  ["({ __proto__: { aN: X } })"],
  ["Object.defineProperty({}, 'a', { value: X })"],
  ["new CN(X)", "class CN { constructor(x) { this.x = x; } }"],
  ["new CN(X)", "class CN { #x; constructor(x) { this.#x = x; } get() { return this.#x; } }"],
  ["new CN(X)", "class CN extends Array { constructor(x) { super(); this.x = x; } }"],
  ["new Map().set(1, X)"],
  ["new Map().set(X, 1)"],
  ["new Set().add(X)"],
  ["new Set([X]).values()"],
  ["[X].values()"],
  ["Promise.resolve([X])"],
  ["new Error('', { cause: X })"],
  ["new Proxy([X], {})"],
  ["new WeakMap().set(lasting, X)"],
  ["hN(X)", "const hN = x => KINDS.reduce((map, key) => map.set(key, x), new WeakMap());"],
  ["hN(X)", "function hN(x) { const o = {}; return (o.late = x), o; }"],
  ["hN(X)", "function hN(x) { const a = []; return a.push(x), a; }"],
  ["hN(X)", "function hN(x) { const a = [1]; return (a.extra = x), a; }"],
  ["hN(X)", "function hN(x) { const o = { x }; return (o.self = { o }); }"],
  ["hN(X)", "function hN(x) { const f = () => 1; return (f.x = x), f; }"],
  ["hN(X)", "function hN(x) { const a = new Uint8Array(9); return (a.x = x), a; }"],
  ["hN(X)", "function hN(x) { const r = /a/; return (r.x = x), r; }"],
  ["hN(X)", "const hN = x => () => x;"],
  ["hN(X)", "const hN = x => y => (x = y ?? x);"],
  ["hN(X)", "const hN = x => ({ get x() { return x; } });"],
  ["hN(X)", "const hN = x => new (class { get() { return x; } })();"],
  ["hN(X)", "const hN = (...list) => list;"],
  ["hN(X)", "function hN() { return arguments; }"],
  ["hN(X)", "function* hN(x) { yield x; }"],
  ["hN.bind(0, X)", "const hN = x => x;"],
  ["hN(X)", "const wN = new WeakMap(); function hN(x) { const key = { kN: 1 }; return wN.set(key, x), key; }"],
  ["hN(X)", "function hN(x) { const key = [1]; return [key, new WeakMap([[key, x]])]; }"],
];
/** A call with X and the text Y, and its callee. W waits, and U uses the parameter "a". */
const WAITERS = [
  ["fN(X, Y)", "async function fN(a, b) { W; }"],
  ["fN(Y, X)", "async function fN(b, a) { U; await 0; U; W; sum += b.length; }"],
  ["fN(X, Y)", "async function fN(a, b) { U; W; U; const c = [b]; await 0; sum += c[0].length; }"],
  ["fN(X, i)", "async function fN(a, n) { if (n & 1) { W; U; } else { W; } await 0; }"],
  ["fN(X)", "async function fN(a) { for (let n = 0; n < 2; n++) { U; if (n) await 0; else W; } }"],
  ["fN(X)", "async function fN(a) { try { W; throw 1; } catch { U; } finally { await 0; } }"],
  ["fN(X)", "async function fN(a) { const c = a; W; sum += !!c; }"],
  ["fN(X)", "async function fN(a) { await 0; a = [a]; W; }"],
  ["fN(X, Y)", "async function fN(a, b) { W; a = [b]; await 0; sum += a[0].length; }"],
  ["fN(X)", "async function fN(a) { (() => (a = { a }))(); W; }"],
  ["fN(X)", "async function fN(a) { const get = () => a; a = [a]; W; sum += get().length; }"],
  ["fN(X)", "async function fN(a) { for await (const b of [1]) W; }"],
  ["fN({ a: X, b: Y })", "const fN = async ({ a, b }) => { sum += b.length; W; };"],
  ["fN([X])", "const fN = async ([a] = [], b = [1]) => { U; W; };"],
  ["fN(1, X)", "async function fN(...a) { sum += a.includes(1); W; }"],
  [
    "fN({ a: X, b3: [i], b30: [i] })",
    `async function fN({ ${Array.from({ length: 32 }, (_, n) => "b" + n)}, a }) { W; }`,
  ],
  ["fN(1, 2, 3, 4, Y, X)", "async function fN(b, c, d, e, f, a) { U; W; }"],
  ["fN(X)", "async function gN(a) { U; W; } const fN = a => gN({ a });"],
  ["fN(X)", "async function gN(a) { U; W; } async function fN(a) { await gN([a]); }"],
  ["new FN(X).run()", "class FN { constructor(a) { this.a = a; } async run() { sum += !!this.a; W; } }"],
  ["fN(X).next()", "async function* fN(a) { U; W; }"],
  ["fN(X)", "async function* gN(a) { yield !!a; } async function fN(a) { for await (const b of gN([a, (a = 0)])) W; }"],
];
const CALLERS = [
  "function cN(i) { return X; }",
  "function cN(i) { X; }",
  "async function cN(i) { await X; }",
  "async function cN(i) { await 0; for (let n = 0; n < 1; n++) await X; sum++; }",
];

export function generate(below: Below, cases: number) {
  const lines: string[] = [];
  let id = 0;
  function wrap(table: string[][], inner: string) {
    const [use, declaration = ""] = table[below(table.length)].map(text => text.replace(/(?<=\w)N\b/g, "" + id));
    lines.push(declaration.replace(/\bW\b/g, "await gate").replace(/\bU\b/g, "sum += !!a"));
    return (id++, use.replace("Y", "'text ' + i").replace("X", inner));
  }
  const names = Array.from({ length: cases }, (_, n) => {
    // The others have nothing to keep.
    let value = below(3) ? `target(${n})` : ["i", "'text ' + i", "[i]"][below(3)];
    for (let depth = below(3) + below(2); depth--;) value = wrap(HOLDERS, value);
    lines.push(CALLERS[below(CALLERS.length)].replace("N", "" + n).replace("X", wrap(WAITERS, value)));
    return "c" + n;
  });
  const start = `function startCases(i) { ${names.map(name => name + "(i);").join(" ")} }`;
  return [...lines.filter(Boolean), start, readFileSync(join(import.meta.dir, "waits.txt"), "utf8")].join("\n");
}
