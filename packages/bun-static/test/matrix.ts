// Every fast path against every kind of value: bun test/matrix.ts [flags of cli.ts]
//
// Each operation has a copy for each diet, which is all that the profile sees it with. Then each copy gets all of the values,
// and has to do what the copy without a diet does. That one has to do what Bun does.

import { writeFileSync } from "node:fs";
import { build, run, scratch } from "./fuzzers/parts/batch";

const split = (text: string) => text.trim().split(/\s*[¦\n]\s*/);
const OPERATIONS = split(`
  !a ¦ a ? 1 : 2 ¦ a ?? 1 ¦ typeof a ¦ -a ¦ +a ¦ ~a ¦ ++a ¦ \`\${a}-\` ¦ a + "" ¦ a | 0 ¦ a >>> 0 ¦ a == null ¦ a === "ab" ¦ a === "" ¦ a === 0 ¦ a === 1
  ${"string object function number boolean symbol"
    .split(" ")
    .map(kind => `typeof a === "${kind}"`)
    .join(" ¦ ")}
  ${"+ - * / % & << >>> < >= == === in instanceof"
    .split(" ")
    .map(operator => `a ${operator} b`)
    .join(" ¦ ")} ¦ a === b ? 1 : 2 ¦ a === a ? 1 : 2
  { switch (a) { case "ab": return 1; case "x": return 2; case "": return 3; case 1: return 4; default: return 5; } }
  a.x ¦ a?.y ¦ a.absent ¦ a.length ¦ a.size ¦ "x" in a ¦ "absent" in a ¦ a.x = b ¦ a.absent = b ¦ a.x++ ¦ delete a.x ¦ a[0] ¦ a[b] ¦ a[b] = 1 ¦ a[1] = b ¦ a.length = 1
  ({ ...a, y: 1 }) ¦ ({ x: 1, ...a, ...b }) ¦ [...a] ¦ { const { x, ...rest } = a; return [x, rest]; } ¦ { const [x, y, z] = a; return [x, y, z]; } ¦ Point.hidden(a)
  { const out = []; for (const x of a) out.push(x, +b); return out; } ¦ { const out = []; for (const x in a) out.push(a[x], +b); return out; }
  { const out = []; for (let i = b, n = 0; i < a.length && n++ < 9; i++) out.push(a[i], i); return out; }
  { let last = -1; for (let i = b, n = 0; i >= 0 && n++ < 9; i--) if (a[i] === a[0]) last = i; return last; }
  { const out = []; for (const [k, v] of Object.entries(a)) out.push(k, v, +b); return out; }
  [a.x, +b, a.x] ¦ [a.x, b.x, a.y] ¦ [a.y, (b.x = 3), (a.y = 4)] ¦ [a[1], +b, a[1], a.length] ¦ [a.x, delete a.x, a.y] ¦ a.x += +b ¦ a[1] += +b
  a(b) ¦ new a(b) ¦ a.m(b) ¦ a.call(b, 1) ¦ a.apply(null, b) ¦ a.get(b) ¦ a.has(b) ¦ a.set(b, 1) ¦ a.add(b) ¦ a.push(b) ¦ a.push(+b) ¦ a.pop() ¦ a.at(b) ¦ a.slice(b)
  a.includes(b) ¦ a.indexOf(b) ¦ a.concat(b) ¦ a.join() ¦ a.charCodeAt(b) ¦ a.codePointAt(b) ¦ a.startsWith(b) ¦ a.startsWith("a") ¦ a.endsWith("abcde") ¦ a.trim() ¦ a.slice(+b) ¦ a.replace(/a/g, "c") ¦ a.split(/b/) ¦ /a/.test(a)
  ${"map filter some every find findLastIndex forEach"
    .split(" ")
    .map(name => `a.${name}(x => (+b, x))`)
    .join(" ¦ ")} ¦ a.flatMap(() => b) ¦ a.flatMap(x => (x ? [x] : []))
  Array.isArray(a) ¦ Object(a) ¦ String(a) ¦ Object.keys(a) ¦ Object.keys(a).length ¦ Object.hasOwn(a, b) ¦ Object.is(a, b) ¦ Math.max(a, b) ¦ Math.min(a, b) ¦ Math.floor(a) ¦ new Set(a).size`);
/** Pairs of operands, in round n. */
const DIETS = split(`
  1, 1 ¦ n + 0.5, n & 1 ¦ "ab", "ab" ¦ text("ab"), text("x") ¦ text("abc"), n & 1 ¦ n % 2 > 0, true ¦ undefined, null ¦ n & 1 ? null : ONE, ONE ¦ n & 1 ? "x" : ONE, "x"
  { x: 1, y: 2 }, { x: 1, y: 2 } ¦ { x: 1, y: 2 }, "x" ¦ { x: 1, y: 2, ["k" + (n % 9)]: 3 }, 1 ¦ n % 5 ? { ["k" + (n % 9)]: 3 } : { x: 1 }, 1 ¦ new Point(1), 1 ¦ new Getter(), 1 ¦ getterOf(n), 1
  [1, 2, 3], n & 1 ¦ [ONE, "ab"], [] ¦ new Uint8Array(3), 1 ¦ new Int32Array(3), 1 ¦ new Map([["x", 1]]), "x" ¦ new Set(["x"]), "x" ¦ plain, [1] ¦ closureOf(n), 1 ¦ Point, 1 ¦ new Point(1), Point`);
/** For either operand. The last ones change the first operand when they are looked at. */
const SECONDS = split(`
  undefined ¦ null ¦ true ¦ 0 ¦ -0 ¦ 1 ¦ 2 ¦ 3 ¦ -1 ¦ 0.5 ¦ NaN ¦ 5e-324 ¦ 2 ** 31 ¦ 2 ** 32 + 1 ¦ 1e20 ¦ "" ¦ "x" ¦ "ab" ¦ text("ab") ¦ text("1") ¦ BigInt("1") ¦ ONE ¦ [] ¦ [1] ¦ Point ¦ subject
  trap(o => (o.length = 0)) ¦ trap(o => delete o.x) ¦ trap(Object.freeze) ¦ trap(o => Object.assign(o, { p: 1, q: 2, r: 3, s: 4, x: 5, 1: 6, 8: 7 }))`);
const FIRSTS = split(`
  false ¦ -Infinity ¦ 0n ¦ Symbol.iterator ¦ text("") ¦ text("\u0100\u{10000}a") ¦ new String("ab") ¦ { x: 1, y: 2 } ¦ { x: [1], y: [2] } ¦ { y: 1, x: 2 } ¦ {} ¦ { x: 1, y: 2, k1: 3 } ¦ { k1: 3 }
  { absent: 1 } ¦ heir({ x: 1, y: 2 }, { absent: 3 }) ¦ heir({ k1: 3 }, { x: 4, absent: 3 }) ¦ heir({ x: 1, y: 2 }, null) ¦ Object.freeze({ x: 1, y: 2 }) ¦ Object.assign({}, { x: 1, y: 2 })
  new Point(2) ¦ heir(new Point(2), { m: () => 7 }) ¦ new Getter() ¦ getterOf(7) ¦ { get x() { return 8; } } ¦ { set x(_) {} } ¦ new Proxy({ x: 1, y: 2 }, {}) ¦ new Proxy([1, 2], {})
  [1, 2, 3] ¦ [[1], [2]] ¦ [1, , 3] ¦ Object.freeze([1, 2, 3]) ¦ heir([1, , 3], heir([5, 6, 7, 8], Array.prototype)) ¦ heir([1, 2], null) ¦ List.of(1, 2) ¦ Object.assign([1, 2], IMPOSTOR)
  Object.defineProperty([1, 2], 1, { get: () => 9 }) ¦ Object.defineProperty([1, 2], "length", { writable: false }) ¦ { ...IMPOSTOR } ¦ heir({}, Array.prototype) ¦ (function () { return arguments; })(1, 2)
  Uint8Array.of(1, 200) ¦ Int8Array.of(1, -2) ¦ Uint8ClampedArray.of(1, 2) ¦ Int32Array.of(1, -2) ¦ Uint32Array.of(1, -2) ¦ Float64Array.of(1, NaN) ¦ new ArrayBuffer(2)
  Object.defineProperty(Uint8Array.of(1, 2), "length", { value: 1 }) ¦ new Map([["x", 1]]) ¦ new Set(["x"]) ¦ Object.assign(new Map(), IMPOSTOR) ¦ heir({}, Map.prototype)
  plain ¦ closureOf(7) ¦ named(x => [x]) ¦ named(plain.bind(1)) ¦ named(class extends Point {})`);

export const MATRIX = `
let subject;
const named = f => Object.defineProperty(f, "toString", { value: () => "f" });
class Point { #hidden = 1; constructor(x) { this.x = x; this.y = 2; } m(b) { return [this.x, b]; } static hidden(o) { return o.#hidden; } }
class Getter { y = 2; get x() { return this.y; } }
class List extends Array {}
function plain(b) { return b; }
const ONE = { x: 1 };
[ONE, named(Point), named(plain)].forEach(Object.freeze);
const [closureOf, getterOf] = [n => named(b => [n, b]), n => ({ get x() { return n; } })];
const [heir, text] = [Object.setPrototypeOf, s => ("-" + s + process.pid).slice(1, 1 + s.length)];
const IMPOSTOR = Object.fromEntries("push slice map get trim charCodeAt replace".split(" ").map(key => [key, x => (x instanceof RegExp ? x.lastIndex++ : key)]));
IMPOSTOR[Symbol.iterator] = () => [7].values();
function trap(change) {
  let isSet = true;
  const spring = () => (isSet && typeof subject === "object" && subject && ((isSet = false), change(subject)), 1);
  return Object.create({ valueOf: spring, get x() { return spring(); }, set x(_) { spring(); } });
}
function show(x, depth) {
  if (Object(x) !== x) return (typeof x)[1] + (Object.is(x, -0) ? "-0" : String(x));
  let out = Array.isArray(x) ? "[" + x.length : "{";
  if (depth && typeof x === "object") for (const key of Object.keys(x)) out += " " + key + ":" + show(x[key], depth - 1);
  return out + "}";
}
function outcome(f, first, second) {
  subject = undefined;
  const [a, b] = [(subject = first()), second()];
  try {
    return show(f(a, b), 2) + show(a, 1);
  } catch (error) {
    return error.name + show(a, 1);
  }
}
const diets = [${DIETS.map(diet => `n => [${diet}]`)}];
const values = [${[...SECONDS, ...FIRSTS].map(value => `[${JSON.stringify(value)}, () => (${value})]`)}];
const operations = [${OPERATIONS.map(code => `\n[${JSON.stringify(code)}, ${`(a, b) => ${code},`.repeat(DIETS.length + 1)}]`)}];
for (const [code, reference, ...copies] of operations)
  if (process.argv[2])
    copies.forEach((f, k) => {
      try {
        for (let n = 0; n < process.argv[2]; n++) f(...diets[k](n));
      } catch {}
    });
  else {
    const trained = [...copies.keys()].filter(k => { try { return copies[k](...diets[k](1)), true; } catch {} });
    for (const [a, first] of values)
      for (const [b, second] of values.slice(0, /\\bb\\b/.test(code) ? ${SECONDS.length} : 1)) {
        const expected = outcome(reference, first, second);
        let line = [code, a, b, expected].join(" ¦ ");
        for (const k of trained) {
          // Its caches have the usual answer at first, and then that for these values.
          copies[k](...diets[k](1));
          for (let n = 0, actual; n < 2; n++)
            if ((actual = outcome(copies[k], first, second)) !== expected) line += " but " + actual + " after diet " + k;
        }
        console.log(line);
      }
  }`;

if (import.meta.main) {
  using directory = scratch();
  const [source, exe, profile] = ["main.mjs", "exe", "profile"].map(directory.file);
  writeFileSync(source, MATRIX);
  const linesOf = async (...cmd: string[]) => {
    const { stdout, exited } = Bun.spawn(cmd);
    const text = stdout.text();
    if (await exited) process.exitCode = 1;
    return (await text).split("\n");
  };
  const expected = linesOf(process.execPath, source);
  async function compare(rounds: string) {
    for (const flag of ["--record", "--profile"]) {
      const error = await build(source, exe + rounds, [...process.argv.slice(2), flag, profile + rounds]);
      if (error) throw new Error(error);
      if (flag === "--record") await run([exe + rounds, rounds]);
    }
    const actual = await linesOf(exe + rounds);
    const wrong = (await expected)
      .slice(0, actual.length)
      .flatMap((line, n) => (line === actual[n] ? [] : `${line}\n${actual[n].slice(0, 300)}`));
    for (const [first, ...rest] of Map.groupBy(wrong, line => line.split("¦")[0]).values())
      (console.log(`after ${rounds} rounds, with ${rest.length} more:\n${first}`), (process.exitCode = 1));
  }
  // Cold, warm and very hot.
  await Promise.all(["3", "60", "1500"].map(compare));
}
