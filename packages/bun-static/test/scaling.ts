// Builds programs of several shapes at 1, 2 and 4 times a size, with a profile, and fails if a phase grows much faster than they do.
//
//   bun test/scaling.ts [size] [shape...]

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const each = (count: number, line: (n: number) => string) =>
  Array.from({ length: count }, (_, n) => line(n)).join("\n");
/** Each declares functions from f0 on, which take a record and a depth. */
const SHAPES: Record<string, (n: number, size: number) => string> = {
  apart: n => `function g${n}(o) { return { k${n}: o.x, list: [o.x, ${n}] }; }
function f${n}(o) { const r = g${n}(o); return r.list.map(x => x + r.k${n})[1]; }`,
  // One function, and so one part, in which all share a type and a place.
  records: (n, size) => `${
    n
      ? ""
      : `var shared = (() => { const h = { p: { x: 0 } };
${each(size, k => `function g${k}(p, d) { return d ? ((h.p = { x: p.x + 1 }), g${(k + 1) % size}({ x: h.p.x }, d - 1)) : p.x; }`)}
return (x, d) => g0({ x }, d); })();`
  }
function f${n}(o, d) { return shared(o.x, d); }`,
  chain: n => `function f${n}(o, d) { return d ? f${Math.max(n - 1, 0)}({ x: o.x + 1, k${n}: o }, d - 1) : o.x; }`,
  cycle: (n, size) => `function f${n}(o, d) {
  return !d ? o.x : o.x & 1 ? f${(n + 1) % size}({ x: o.x + 1, k${n}: o }, d - 1) : f${(7 * n) % size}(o, d - 1);
}`,
  hub: n => `function f${n}(o) { return through({ x: o.x, k${n}: ${n} }, r => r.x + r.k${n}); }`,
  classes: n => `class C${n} extends Base { k${n} = ${n}; step(o) { return { x: o.x + this.k${n} }; } }
function f${n}(o) { return new C${n}().run(o).x; }`,
  // Many structs have one key, and many rules are in one file.
  declared:
    n => `function f${n}(o) { "use struct S${n >> 1}${n & 1 ? "" : ` { x: int, rare k${n} }`}"; "use let r: S${n >> 1}";
return through({ x: o.x, k${n & -2}: ${n} }, r => r.x + r.k${n & -2}); }`,
  awaits: n => `async function f${n}(o, d) { return d ? 1 + (await f${n >> 1}({ x: o.x, k${n}: [o] }, d - 1)) : o.x; }`,
  // One long function.
  appends: (n, size) => `function f${n}(o) { let s = "", t = "";
${each(n ? 1 : size >> 2, k => `let u${k} = ""; for (let i = 0; i < 2; i++) (s += o.x), (u${k} += "a"); if (o.x === ${k}) t = s + u${k};`)}
return s.length + t.length; }`,
  // One long round of a loop, with many ways out of its lane.
  rounds: (n, size) => `function f${n}(o) { const bytes = new Int8Array(2000); let x = o.x, y = 0;
for (let i = 0; i < ${n ? 1 : 900}; i++) { x &= 255;
${each(n ? 1 : size >> 2, k => `x += bytes[i + ${k % 1000}] * ${k + 2}; y = (y + (x >>> 3)) | 0;`)}
} return x + y; }`,
  modules: n => `var t${n};
var init${n} = __esm(() => { init${n >> 1}(); t${n} = Object.fromEntries([["k${n}", new Base], ["up", t${n >> 1}]]); });
function f${n}(o) { init${n}(); return o.x + Object.keys(t${n}).length; }`,
};
const programOf = (shape: string, size: number) => `// @bun
var __esm = (fn, res) => () => (fn && (res = fn(fn = 0)), res);
var table = new Map();
function through(r, f) { table.set(r.x & 3, { r, f }); const found = table.get(r.x & 3); return found.f(found.r); }
class Base { run(o) { return this.step(o); } }
${each(size, n => SHAPES[shape](n, size))}
async function main(all) {
  let sum = 0;
  for (const f of all) for (let x = 0; x < 70; x++) sum += await f({ x }, 2);
  console.log(sum);
}
main([${each(size, n => `f${n},`)}]);
/* Long enough to use all cores. ${" ".repeat(5e6)} */`;

const PHASES = { scan: "top-level", lower: "lowered", solve: "solved the", plan: "has the plans", link: "wrote the e" };
const [size, shapes] = [+(process.argv[2] ?? 5000), process.argv.slice(3)];
const cwd = mkdtempSync(join(tmpdir(), "scaling-"));
function run(...cmd: string[]) {
  const env = { ...process.env, BUN_STATIC_STATS: "1", BUN_STATIC_SOLVE: "1" };
  const { success, stdout, stderr } = Bun.spawnSync(cmd, { cwd, env, timeout: 300_000 });
  if (!success) throw new Error(`${cmd.slice(-2)} has failed:\n${stderr.subarray(-600)}`);
  return [`${stdout}`, `${stderr}`];
}
const build = (...flags: string[]) =>
  run(
    process.execPath,
    join(import.meta.dir, "../cli.ts"),
    ..."main.mjs -o main --no-bundle --sealed --with records".split(" "),
    ...flags,
  );
/** The seconds of each phase, and of the prebuild. */
function measure(shape: string, size: number) {
  writeFileSync(join(cwd, "main.mjs"), programOf(shape, size));
  build("--record", "profile");
  run("./main");
  const lines = build("--profile", "profile")[1].split("\n");
  if (run("./main")[0] !== run(process.execPath, "main.mjs")[0]) throw new Error("another output than Bun's");
  const ends = [...Object.values(PHASES), "evaluated"].map(text => parseFloat(lines.find(s => s.includes(text))!));
  return ends.map((end, n) => end - (ends[n - 1] ?? 0));
}
for (const shape of shapes.length ? shapes : Object.keys(SHAPES))
  try {
    const rows = [1, 2, 4].map(times => measure(shape, times * size));
    const cells = [...Object.keys(PHASES), "prebuild"].map((name, n) => {
      const isSteep = rows[2][n] > 1 + 6 * rows[0][n];
      if (isSteep) process.exitCode = 1;
      return `${name} ${rows.map(row => row[n].toFixed(1)).join("/")}${isSteep ? " STEEP" : ""}`;
    });
    console.log(shape.padEnd(8), cells.join(", "));
  } catch (error) {
    (console.log(shape, `${error}`), (process.exitCode = 1));
  }
rmSync(cwd, { recursive: true });
