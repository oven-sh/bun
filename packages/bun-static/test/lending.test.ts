// Puts each sort of owned value into each place of the built-ins of lending.ts, and keeps the result or the error.

import { expect, test } from "bun:test";
import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const { BORROWERS } = hasTier ? await import("../src/parts/lending") : ({} as never);
const { allModels } = hasTier ? await import("../src/parts/models") : ({} as never);
const { shortcutOf } = hasTier ? await import("../src/parts/owned") : ({} as never);
const { programOf } = hasTier ? await import("./fuzzers/proofs/run") : ({} as never);

const VALUES = [
  "`${HIGH}${String.fromCharCode(0xdc00 + n)}`",
  "`${NONE}${n & 7}`",
  "`${NONE}${String.fromCharCode(0x3000 + n)}`",
  "`a text that is long enough for a view, ${n}`",
  "`${n}${LONG}`",
  "`$<a_name_that_is_long_enough_for_a_view${n}>$&`",
  "({ v: n })",
  "({ 0: [n], 1: [n], length: 2 })",
  "({ v: n, toString() { return kept.push(this), 'a'; } })",
  "({ v: n, constructor: spy, then: keep, exec: keep, join: keep, next: keep, return: keep })",
  "({ name: `a name that is long enough for a view, ${n}`, constructor: { name: `a class ${n}` } })",
  "[`an element ${n}`]",
  "[[n], { v: n }]",
  "(() => n)",
  "new Map([[[n], [n]]])",
  "/(?<x>a)/g",
];
const PLACES = `
[X].at(0) ¦ [1].at(X) ¦ [...[X].entries()] ¦ [X].every(keep) ¦ [1].every(keep, X) ¦ [1].every(X) ¦ [X].filter(Boolean) ¦ [X].find(x => x) ¦ [X].findLast(x => x) ¦ [X].findLastIndex(keep)
[X].findIndex((x, i, all) => keep(all[i])) ¦ [X].flat() ¦ [[X]].flat() ¦ [X, spy].flat() ¦ [1].flatMap(() => X) ¦ [1].flatMap(() => [X]) ¦ [1].forEach(function () { keep(this); }, X)
[X].includes(spy) ¦ [spy].includes(X) ¦ [1].indexOf(1, X) ¦ [X].join() ¦ [X, ""].join("") ¦ [X, null].join("") ¦ ["", ""].join(X) ¦ [null, null].join(X) ¦ [[X]].join(spy)
[X].map(String) ¦ [X].map(Object) ¦ [X].map(Object.values) ¦ [1].map(() => X) ¦ [1].map(X) ¦ [X].pop() ¦ [X].shift() ¦ [X].reduce(() => 1) ¦ [].reduce(() => 1, X) ¦ [1, 2].reduce(x => (keep(x), X), 0)
[1, X].reverse()[0] ¦ [1, X].toReversed()[0] ¦ [1, X].slice(1)[0] ¦ [1, X].splice(1)[0] ¦ [1].slice(X) ¦ [X].some(keep) ¦ [undefined, X].sort()[0] ¦ [1, X].sort(() => -1)[0] ¦ [1, 2].sort(() => X)
{ const p = [1, X]; p.shift(); return p[0]; } ¦ { const p = [X, 1]; p.unshift(1); return p[1]; } ¦ { const p = [1]; p.splice(0, 0, X); return p[0]; } ¦ { const p = [X, 1]; return [p.splice(0, 1, 2, X), p]; } ¦ { const p = []; p.push(1, 2, 3, 4, X); return p[4]; }
{ const p = Object.entries({ a: X })[0]; p.reverse(); return p[0]; } ¦ { const p = Object.entries({ a: X })[0]; p.shift(); return p[0]; } ¦ { const p = Object.entries({ a: X })[0]; p.unshift(1); return p[2]; }
{ for (const p of new Map([[X, 1]])) { p.sort(() => -1); return p[1]; } } ¦ { for (const p of [X].entries()) { p.splice(0, 1); const [a] = p; return a; } }
{ const all = Object.entries({ a: X }); all[0].reverse(); return [...new Map(all).keys()]; } ¦ Object.entries({ a: X }).map(p => p.reverse())[0][0] ¦ Object.entries({ a: X })[0].slice(1)[0]
{ const p = [X]; p.constructor = Species; p.slice(); } ¦ { const p = [X]; p.join = keep; String(p); } ¦ new Species(1).map(() => X).length ¦ void new Species().push(X) ¦ void Array.from.call(Species, [X])
Array.from(X) ¦ Array.from(X, x => x) ¦ Array.from(X, keep) ¦ Array.from(spy, () => X) ¦ Array.from([1], keep, X) ¦ Array.from([1], X) ¦ Array.from({ length: X }) ¦ Array.isArray(X)
X.charAt(0) ¦ X.charAt("0") ¦ X.charCodeAt(spy) ¦ X.endsWith(spy) ¦ "a".includes(X) ¦ "a".startsWith(X) ¦ "a".indexOf(X) ¦ "a".lastIndexOf(X, X) ¦ X.slice() ¦ X.slice("1") ¦ X.substr(1) ¦ X.substring(1)
X.toLowerCase() ¦ X.toUpperCase() ¦ X.trim() ¦ X.trimEnd() ¦ X.trimStart() ¦ X.split() ¦ X.split("") ¦ X.split(/(?:)/u)[0] ¦ X.split(/(.+)/)[1] ¦ X.split(spy) ¦ "a".split(X)
X.match(/.+/)[0] ¦ X.match(/.+/g)[0] ¦ X.match(/./).input ¦ X.match(/(?<x>.+)/d).groups.x ¦ Object.values(X.match(/./)) ¦ ({ ...X.match(/./) }).input ¦ "a".match(X) ¦ X.match(odd) ¦ X.search(odd) ¦ "a".search(X)
(X.search(/./), RegExp.input) ¦ void X.search(/(?i:.+)/) ¦ void /(?<x>.+)/.exec(X) ¦ odd.test(X) ¦ /.+/.exec(X)[0] ¦ { const r = /a/g; r.lastIndex = X; return r.test("a"); } ¦ { const r = /a/; r.exec = keep; r.test(X); }
X.replace("zz", "") ¦ X.replace(/^./y, "") ¦ "a".replace("a", X) ¦ "a".replace(/(?<x>a)/, X).length ¦ "a".replace(X, "$&") ¦ X.replace(/./, (m, i, s) => keep(s)) ¦ X.replace(/.(.*)/g, (m, rest) => keep(rest)) ¦ X.match(/.(?<rest>.*)/).groups ¦ "a".replaceAll("a", () => X) ¦ X.replaceAll(/a/, "") ¦ X.replace(odd, "")
new Map(X) ¦ new Map([X]) ¦ new Map([[1, X]]).get(1) ¦ new Map().set(X, 1).keys() ¦ [...new Map().set(1, X).values()] ¦ table.get(X) ¦ new Map().has(X) ¦ new Map().delete(X) ¦ new Set(X) ¦ [...new Set().add(X)] ¦ [...new Set(X)]
Math.floor(X) ¦ Math.max(...X) ¦ Math.min(1, X) ¦ Number(X) ¦ String(X) ¦ Boolean(X) ¦ Object(X) ¦ parseInt(X) ¦ void new Promise(X) ¦ void new Promise(ok => ok(X)).then(keep) ¦ void new Promise(() => { throw X; }).catch(keep)
Object.keys(X) ¦ Object.values(X) ¦ Object.entries(X) ¦ Object.keys(X).length ¦ Object.fromEntries(X) ¦ Object.fromEntries([X]) ¦ Object.fromEntries([[X, 1]]) ¦ String(Object.fromEntries([["toString", keep], ["v", X]])) ¦ Object.hasOwn(X, spy) ¦ Object.hasOwn(spy, X)
JSON.stringify(X) ¦ JSON.stringify([X, spy]) ¦ JSON.stringify([X, 1n]) ¦ JSON.stringify([1], null, X) ¦ JSON.stringify({ a: X }, keep) ¦ JSON.stringify({ ...{ toJSON: keep }, v: X }) ¦ PATH.parse(X) ¦ PATH.basename(X) ¦ PATH.dirname(X)
PATH.join(X) ¦ PATH.join("/", X) ¦ PATH.normalize(X) ¦ PATH.resolve("/", X) ¦ PATH.relative("/", "/" + X) ¦ PATH.isAbsolute(X) ¦ Buffer.byteLength(X) ¦ X.codePointAt(spy) ¦ X.isWellFormed()
Reflect.ownKeys(X) ¦ Object.getOwnPropertySymbols(X) ¦ Object.getPrototypeOf({ __proto__: X }) ¦ Object.is(X, spy) ¦ { const [, a] = X; return a; }
[...X] ¦ keep(...X) ¦ ({ ...X }) ¦ ({ a: 1, ...X }) ¦ { const { v, ...rest } = X; return rest; } ¦ { const [a] = X; return a; } ¦ { const [, ...rest] = [1, X]; return rest[0]; } ¦ { for (const x of X) return x; } ¦ { for (const k in X) return k; }
{ for (const [a] of [X]) return a; } ¦ { for (const x of [X]) throw x; } ¦ X() ¦ new (X)() ¦ "a" in X ¦ ({}) instanceof X ¦ (function* () { yield X; })().next().value ¦ ({})[X]
`
  .trim()
  .split(/ ¦ |\n/);
const HEAD = `import PATH from "node:path";
const kept = [], [NONE, HIGH, LONG] = JSON.parse(JSON.stringify(["", "\\ud83d", "long ".repeat(900)]) + process.argv.slice(9));
function keep(...args) { return kept.push(this, ...args), null; }
const spy = new Proxy([1], { get: (o, key) => (kept.push(key), o[key]), getOwnPropertyDescriptor: (o, key) => (kept.push(key), Reflect.getOwnPropertyDescriptor(o, key)) });
class Species extends Array { constructor() { super(1, 2); kept.push(this); } }
const odd = Object.assign(/a/, { exec: keep }), table = Object.assign(new Map(), { get: keep });
const show = (x, depth = 4) => x === spy ? "spy" : Object(x) !== x ? String(x).slice(0, 60) : x instanceof Error ? x.message.slice(0, 200) :
  typeof x === "function" ? x.name || x() : depth && (x[Symbol.iterator] ? [...x] : Object.entries(x).flat()).slice(0, 6).map(y => show(y, depth - 1)).join();
const smear = k => k && (k + "????????????????????????????????????????????????").indexOf("!") + ("?" + k + LONG).indexOf("!") + smear(k - 1);
function later(n) { noise(n), smear(4); for (const x of [RegExp.lastMatch, ...kept.splice(0, 30)]) out += show(x); kept.length = 0; }
`;

test.skipIf(!hasTier)("each borrower has a model", () =>
  expect([...BORROWERS].filter(name => !allModels().has(name))).toEqual([]),
);
test.skipIf(!hasTier)("and a shortcut", () =>
  expect([...BORROWERS].filter(name => !/^runtime:/.test(name) && !shortcutOf(name))).toEqual([]),
);

test.concurrent.skipIf(!hasTier).each([0, 1, 2, 3])(
  "a built-in keeps nothing that it has borrowed, part %d",
  async part => {
    using directory = scratch();
    const codes = VALUES.filter((_, n) => n % 4 === part).flatMap(x =>
      PLACES.map(code => code.replace(/\bX\b/g, () => x)),
    );
    const cases = codes.map(
      (code, n) => `${n ? "" : HEAD}function f$N(n) ${code[0] === "{" ? code : `{ return ${code}; }`}
function run$N(n) { try { kept.push(f$N(n)); } catch (error) { kept.push(error); } later(n); }`,
    );
    const source = directory.file("main.mjs");
    await Bun.write(
      source,
      programOf(cases, 0, () => 0),
    );
    async function linesOf(name: string, flags: string[]) {
      const cli = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", directory.file(name)];
      expect(await run([...cli, "--sealed", "--no-bundle", ...flags], {}, 600)).toMatchObject({ code: 0 });
      const lines: string[] = [];
      while (lines.length < cases.length) {
        const { out, errors } = await run([directory.file(name), `${lines.length}`, "998"]);
        if (lines.push(...out.split("\n").slice(0, -1)) < cases.length)
          lines.push(`${name} ends: ${errors.slice(0, 40)}`);
      }
      return lines;
    }
    // One after the other, since each of these builds takes several GB.
    const plain = await linesOf("plain", ["--without", "ownership,solver"]);
    const others = [await linesOf("owned", []), await linesOf("checked", ["--check"])];
    const wrong = codes.filter((_, n) => others.some(lines => lines[n] !== plain[n]));
    expect(wrong).toEqual([]);
  },
  900_000,
);
