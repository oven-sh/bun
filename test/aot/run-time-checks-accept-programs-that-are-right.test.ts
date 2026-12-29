import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const programs: Record<string, { check: string; harden?: string; file: string; source: string; stdout: string }> = {
  "a method read off a literal that is a prototype, for a call alone": {
    check: "CheckWalkAtRunTime",
    file: "main.cjs",
    source: `function Shape() { this.n = 1; }
Shape.prototype = { area: function () { return this.n; }, twice() { return this.n * 2; } };
const shape = new Shape();
for (let i = 0; i < 2; i++) console.log(shape.area === Shape.prototype.area, Shape.prototype.area.call(shape), Shape.prototype.twice.apply(shape));
console.log(new Shape().twice === Shape.prototype.twice, Object.getPrototypeOf(shape).area === shape.area);
`,
    stdout: "true 1 2\ntrue 1 2\ntrue true\n",
  },
  "a method read off a prototype before any object finds it": {
    check: "CheckWalkAtRunTime",
    file: "main.cjs",
    source: `function Shape() { this.n = 1; }
Shape.prototype.area = function () { return this.n; };
const shape = new Shape();
function first() { return Shape.prototype.area.call({ n: 5 }); }
const r = first(), a = Shape.prototype.area, b = shape.area;
console.log(r, a === b, b === Object.getPrototypeOf(shape).area, new Shape().area === a);
`,
    stdout: "5 true true true\n",
  },
  "two stores into one field in an iteration that runs again": {
    check: "CheckEffectsAtRunTime",
    file: "main.ts",
    source: `interface P { x: number; y: number; dy: number; hits: number }
function step(ps: P[]): void { for (const p of ps) { if (p.x < 1) { p.hits++; p.y += 2; p.hits++; } p.dy -= p.hits; } }
const ps: P[] = [];
for (let i = 0; i < 9; i++) ps.push({ x: i - 4, y: 0, dy: 0, hits: 0 });
for (let r = 0; r < 4; r++) { if (r === 2) { ps[3].x = 0; (ps[3] as any).dy = "7"; } step(ps); }
console.log(ps.map(p => [p.x, p.y, String(p.dy), p.hits].join()).join(" "));
`,
    stdout: "-4,8,-20,8 -3,8,-20,8 -2,8,-20,8 0,8,-7,8 0,8,-20,8 1,0,0,0 2,0,0,0 3,0,0,0 4,0,0,0\n",
  },
  "two stores into one field outside of any arm": {
    check: "CheckEffectsAtRunTime",
    file: "main.ts",
    source: `interface P { dy: number; hits: number }
function step(ps: P[]): void { for (const p of ps) { p.hits++; p.hits++; p.dy -= p.hits; } }
const ps: P[] = [];
for (let i = 0; i < 4; i++) ps.push({ dy: 0, hits: 0 });
for (let r = 0; r < 4; r++) { if (r === 2) (ps[1] as any).dy = "9"; step(ps); }
console.log(ps.map(p => [String(p.dy), p.hits].join()).join(" "));
`,
    stdout: "-20,8 -5,8 -20,8 -20,8\n",
  },
  "the closure of a literal's method is made by the read that calls it": {
    check: "CheckEffectsAtRunTime",
    file: "main.ts",
    source: `const o = { [Symbol.asyncIterator]() { let i = 0; return { async next(): Promise<IteratorResult<number>> { return i < 3 ? { value: ++i, done: false } : { value: undefined, done: true }; } }; } };
async function sum(l: AsyncIterable<number>): Promise<number> { let s = 0; for await (const x of l) s += x; return s; }
sum(o).then(s => console.log(s));
`,
    stdout: "6\n",
  },
  "a list of keys renumbers the added properties of an object": {
    check: "CheckEffectsAtRunTime",
    file: "main.ts",
    source: `function f(n: number, step: number): string {
  const d: any = {};
  for (let i = 0; i < n; i++) d["k" + i] = i;
  for (let i = 0; i < n; i += step) delete d["k" + i];
  let c = 0;
  d.total = 0;
  for (let i = 0; i < 30; i++) { d.total += i; if (i === 11) c += Object.keys(d).length + Reflect.ownKeys(d).length + Object.getOwnPropertyNames(d).length; d.total++; }
  return c + " " + d.total + " " + d.k1 + " " + Object.keys(d).length;
}
console.log(f(4, 2), f(70, 3), f(300, 150), f(300, 2));
`,
    stdout: "9 465 1 3 141 465 1 47 897 465 1 299 453 465 1 151\n",
  },
  "a for-in in a called closure renumbers the added properties of an object": {
    check: "CheckEffectsAtRunTime",
    file: "main.mjs",
    source: `function build(n, step) {
  const d = {};
  for (let i = 0; i < n; i++) d["k" + i] = i;
  for (let i = 0; i < n; i += step) delete d["k" + i];
  return d;
}
const names = JSON.parse('["k299","k1"]');
function f(d, k) {
  let t = 0;
  for (const q of names) { if (q === k) t += (() => { let c = 0; for (const q in d) c++; return c; })(); t += d[q] | 0; }
  return t;
}
for (const step of [3, 150]) for (const k of names) console.log(step, k, f(build(300, step), k));
`,
    stdout: "3 k299 500\n3 k1 500\n150 k299 598\n150 k1 598\n",
  },
  "a for-in in a called closure gives the key order of one object a number": {
    check: "CheckEffectsAtRunTime",
    file: "main.mjs",
    source: `function build(n, step) {
  const d = {};
  for (let i = 0; i < n; i++) d["k" + i] = i;
  for (let i = 0; i < n; i += step) delete d["k" + i];
  return d;
}
function sum(d) {
  let h = 0;
  for (const [k, v] of Object.entries(d)) h = (h * 31 + k.length * 7 + v) % 1000003;
  return Object.keys(d).length + ":" + h;
}
const names = JSON.parse('["k299","k1","k2","k151","k298","zz"]');
function f(d, k) {
  let t = 0;
  for (const q of names) { const a = d[q]; if (q === k) t += (() => { let c = 0; for (const q in d) c++; return c; })(); d[q] = (a | 0) + 1; t += d[q]; }
  return t;
}
for (const n of [8, 70]) for (const k of names) {
  const d = build(n, 2);
  d.k299 = 1;
  d.k2 = 2;
  const r = f(d, k);
  console.log(n, k, r, sum(d));
  for (let i = 0; i < 600; i++) d["w" + i] = i;
  for (let i = 0; i < 600; i += 2) delete d["w" + i];
  console.log(f(d, k), sum(d));
}
`,
    stdout:
      "8 k299 16 9:667653\n325 309:343363\n8 k1 16 9:667653\n325 309:343363\n8 k2 16 9:667653\n325 309:343363\n8 k151 16 9:667653\n325 309:343363\n8 k298 17 9:667653\n325 309:343363\n8 zz 18 9:667653\n325 309:343363\n70 k299 47 40:765660\n356 340:613805\n70 k1 47 40:765660\n356 340:613805\n70 k2 47 40:765660\n356 340:613805\n70 k151 47 40:765660\n356 340:613805\n70 k298 48 40:765660\n356 340:613805\n70 zz 49 40:765660\n356 340:613805\n",
  },
  "a for-in in a called closure numbers a key order that the object already has": {
    check: "CheckEffectsAtRunTime",
    file: "main.mjs",
    source: `function sum(d) { let h = 0; for (const [k, v] of Object.entries(d)) h = (h * 31 + k.length * 7 + String(v).length) % 1000003; return Object.keys(d).length + ":" + h; }
function build(m, step, n) {
  const o = { d: "s" };
  for (let i = 0; i < m; i++) o["k" + i] = i;
  for (let i = 0; i < m; i += step) delete o["k" + i];
  return o;
}
function f(o) {
  let s = "", t = 0;
  o.c = 1;
  t += (() => { let c = 0; for (const z in o) c++; return c; })();
  o.c = 2;
  t += (() => { let c = 0; for (const z in o) c++; return c; })();
  s += o.c + sum(o);
  delete o.c;
  { const y = o.d; t += (() => { let c = 0; for (const z in o) c++; return c; })(); o.d = y; s += o.d === y; }
  return s + " " + t + " " + sum(o);
}
for (const m of [0, 5, 70, 300]) console.log(m, f(build(m, 2, 1)));
`,
    stdout:
      "0 22:256true 5 1:8\n5 24:253216true 11 3:8168\n70 237:755779true 110 36:282445\n300 2152:150426true 455 151:166143\n",
  },
  "the first read of an object that was filled by key gives it a structure that others share": {
    check: "CheckEffectsAtRunTime",
    file: "main.ts",
    source: `const list: number[] = JSON.parse("[0,4,8,1,5,9,2,6,10,3,7,0]");
const copies: ((x: any) => any)[] = [x => x, x => ({ ...x })];
const which: number = JSON.parse("1");
function f(n: number): string {
  const d: any = {};
  for (let i = 0; i < n; i++) d["k" + i] = i;
  delete d.k0;
  const o: any = copies[which](d);
  let s = 0;
  for (let i = 0; i < list.length; i++) { s += o.k1; o.k151 = s & 7; if (i === 5) s += Object.keys(d).length; }
  return s + " " + o.k1 + " " + o.k151 + " " + Object.keys(o).length + " " + Object.keys(d).length;
}
console.log(f(4), f(70), f(300));
`,
    stdout: "15 1 7 4 3 81 1 1 70 69 311 1 7 299 299\n",
  },
  "an array grows while its storage is held": {
    check: "CheckEffectsAtRunTime",
    harden: "proof-checks",
    file: "main.mjs",
    source: `function parens(s) { const open = []; for (let i = 0; i < s.length; i++) { if (s[i] === "(") open.push(i); else if (s[i] === ")") open.pop(); } return open; }
function either(list) { const out = []; for (let i = 0; i < list.length; i++) { if (list[i] & 1) out.push(list[i]); else if (out.length > 2) out.pop(); } return out; }
for (const s of ["(a", "(a(b)c(", "", ")((", "((((((((((".repeat(20) + ")"]) console.log(parens(s).length);
for (const n of [0, 5, 18, 400]) { const out = either(Array.from({ length: n }, (_, i) => (i * 7 + (i >> 3)) % 11)); console.log(n, out.length, out.slice(-4).join()); }
`,
    stdout: "1\n2\n0\n2\n199\n0 0 \n5 2 7,3\n18 2 7,3\n400 3 7,3,9\n",
  },
  "the first construction makes an object a prototype in a loop": {
    check: "CheckEffectsAtRunTime",
    harden: "proof-checks",
    file: "main.cjs",
    source: `function go(at, n, key) {
  function F(a) { this.a = a; }
  const proto = { m: 0, k: 1 };
  F.prototype = proto;
  let t = "";
  for (let i = 0; i < n; i++) { proto[key] = i; if (i >= at) t += "," + new F(i).m; }
  return t + "|" + proto.m + proto.k;
}
for (const at of [0, 7]) for (const key of ["m", "k"]) console.log(at, key, go(at, 12, key));
`,
    stdout:
      "0 m ,0,1,2,3,4,5,6,7,8,9,10,11|111\n0 k ,0,0,0,0,0,0,0,0,0,0,0,0|011\n7 m ,7,8,9,10,11|111\n7 k ,0,0,0,0,0|011\n",
  },
  "the first construction makes a constructor's own prototype one": {
    check: "CheckEffectsAtRunTime",
    harden: "proof-checks",
    file: "main.cjs",
    source: `function Url() { this.href = null; }
Url.prototype.parse = function (text) { this.href = text; return this; };
function parse(text) { const u = new Url(); u.parse(text); return u; }
class Base { constructor() { this.m = 0; } }
function made(at) { function F(a) { this.a = a; } const proto = new Base(); F.prototype = proto; let s = 0; for (let i = 0; i < 20; i++) { proto.m = i; if (i > at) s += new F(i).m; } return s; }
console.log(parse("x").href, made(3), made(19), made(0));
`,
    stdout: "x 184 0 190\n",
  },
};

for (const [name, { check, harden, file, source, stdout }] of Object.entries(programs)) {
  test(`${check}: ${name}`, async () => {
    using dir = tempDir("aot-run-time-checks", { [file]: source });
    const cwd = String(dir);
    const executable = join(cwd, "program");
    const build = [
      bunExe(),
      "build",
      "--compile",
      "--aot",
      ...(harden ? [`--aot-harden=${harden}`] : []),
      `--aot-testing=${check}`,
      file,
      "--outfile",
      executable,
    ];
    expect((await run(build, cwd, bunEnv)).exitCode).toBe(0);
    const plain = await run([bunExe(), file], cwd, bunEnv);
    expect({ stdout: plain.stdout, exitCode: plain.exitCode }).toEqual({ stdout, exitCode: 0 });
    const compiled = await run([executable], cwd, { ...bunEnv, BUN_AOT_EFFECTS_NET_GOES_ON: undefined });
    expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout, exitCode: 0 });
  }, 240_000);
}
