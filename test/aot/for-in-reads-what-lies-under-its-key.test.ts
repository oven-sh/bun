import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

// The enumerator of a compiled object knows where the values of its names lie, and a read under the key of a turn loads them from there for as long as the object has the same names.
const program = `"use strict";
const out = [];
const show = v => JSON.stringify(v, (k, x) => x === undefined ? "undefined" : typeof x === "function" ? "fn" : typeof x === "bigint" ? "n" + x : x);
const J = s => JSON.parse(s);
class P { x = 1; y = "t"; constructor(z) { if (z) this.z = z; } get g() { return 5; } }
class Q extends P { w = null; #p = 3; own() { for (const k in this) out.push("in " + k + show(this[k])); return this.#p; } }
const up = Object.create({ above: 1, a: "hidden" }); up.a = 2; up.b = 3;
const makers = [
  () => ({ a: 1, b: "x", c: true, d: null, e: undefined, f: 1.5, g: { h: 1 }, i: [1], j: 5n, k() {} }), () => J('{"a":1,"b":"x","c":[1],"d":null,"e":2.5}'), () => new P(), () => new P(7), () => new Q(1), () => up,
  () => ({ get a() { return out.push("get a"); }, b: 2, set c(v) { out.push("set c" + show(v)); } }), () => { const o = { a: 1, b: 2, c: 3 }; delete o.b; return o; }, () => { const o = { a: 1, b: 2 }; o["n" + o.a] = 9; o.z = 1; return o; },
  () => { const o = J('{"a":1,"b":2}'); Object.defineProperty(o, "h", { value: 1 }); Object.defineProperty(o, "r", { value: 4, enumerable: true }); return o; }, () => Object.freeze({ a: 1, b: 2 }), () => [4, 5], () => "ab", () => null, () => undefined, () => 3,
  () => new Proxy({ a: 1, b: 2 }, { get(t, k) { out.push("trap " + String(k)); return t[k]; }, ownKeys(t) { out.push("keys"); return Reflect.ownKeys(t); } }), () => Object.assign(function f() {}, { a: 1 }), () => { const o = {}; for (let i = 0; i < 30; i++) o["m" + i] = i; return o; }, () => { const o = { 2: 1, 1: 2, a: 3 }; return o; },
  () => { const o = { a: 1, [Symbol.for("s")]: 2, b: 3 }; return o; }, () => { const o = new P(); o.late = 1; o["l" + 1] = 2; return o; }, () => { const o = { a: 1, b: 2 }; Object.defineProperty(o, "a", { get() { return out.push("late get"), 8; }, enumerable: true, configurable: true }); return o; }, () => process.versions.node.slice(0, 0) + "q", () => new Date(0), () => new Map([[1, 2]]), () => ({ a: -0, b: NaN, c: Infinity, d: 2 ** 40, e: -5, f: "" }),
];
const own = Object.prototype.hasOwnProperty;
const uses = {
  copy: s => { const t = {}; for (const k in s) t[k] = s[k]; return t; }, own: s => { const t = {}; for (const k in s) if (own.call(s, k)) t[k] = s[k]; return t; }, merge: s => { const t = { a: 0, q: 1 }; for (const k in s) t[k] = s[k]; return t; }, hasOwn: s => { const t = []; for (const k in s) t.push(k, Object.hasOwn(Object(s), k), s[k]); return t; }, member: s => { let t = ""; for (const k in s) t += k + (s.hasOwnProperty(k) ? "+" : "-") + show(s[k]); return t; },
  remove: s => { const t = []; for (const k in s) { if (k === "a") try { delete s.b; } catch {} t.push(k, s[k]); } return t; }, add: s => { const t = []; let n = 0; for (const k in s) { if (n++ < 1) try { s.added = n; } catch {} t.push(k, s[k]); } return t; }, accessor: s => { const t = []; for (const k in s) { if (k === "a") try { Object.defineProperty(s, "b", { get() { return out.push("new get"), "got"; }, enumerable: true, configurable: true }); } catch {} t.push(k, s[k]); } return t; },
  change: s => { const t = []; for (const k in s) { try { s[k] = t.length; } catch {} t.push(k, s[k]); } return t; }, twice: s => { let t = ""; for (const k in s) for (const l in s) t += show(s[k]) + show(s[l]); return t.length; }, proto: s => { const t = []; let n = 0; for (const k in s) { if (n++ === 0) try { Object.setPrototypeOf(s, { b: "new above" }); delete s.b; } catch {} t.push(k, s[k]); } return t; }, gc: s => { const t = []; for (const k in s) { t.push({ k: [k] }, s[k]); if (t.length % 4 === 0) for (let i = 0; i < 20; i++) t.length && ({ i, s: [i] }); } return t; },
  undef: s => { const t = []; for (const k in s) { if (k === "b") try { s.b = undefined; } catch {} t.push(k, s[k], k in Object(s)); } return t; }, empty: s => { const t = []; for (const k in s) { if (k === "a") try { for (const l of Object.keys(s)) delete s[l]; } catch {} t.push(k, s[k]); } return t; },
};
for (let round = 0; round < 4; round++) for (const u in uses) for (let m = 0; m < makers.length; m++) { const at = out.length; let r; try { r = show(uses[u](makers[m]())); } catch (e) { r = e.name + ":" + e.message; } out.push(u + " " + m + " " + r); }
new Q(2).own();
console.log(out.join("\\n"));
`;

test.concurrent.each(["program.cjs", "program.mjs"])("what a for-in reads under its own key, in %s", async file => {
  using dir = tempDir("aot-for-in-reads", { [file]: program });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const build = [bunExe(), "build", "--compile", "--aot", file, "--outfile", "program"];
  expect(await run(build, directory, env)).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), file], directory, env),
    run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
  ]);
  expect(plain).toMatchObject({ exitCode: 0 });
  expect(compiled.stdout.split("\n")).toEqual(plain.stdout.split("\n"));
  expect(compiled).toMatchObject({ stderr: plain.stderr, exitCode: 0 });
});
