// Runs alone: it judges by the processor seconds of builds.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { reads } from "./harness/reads";
import { describe, test } from "./supported";

// A build finds what `require(object.name)` may name. It listed all the members of the object for each read, if one key of it was computed, and again after each store.
const read = (expression: string) => `try { require(${expression}); } catch {}`;
const upTo = (count: number, line: (index: number) => string) =>
  Array.from({ length: count }, (_, index) => line(index));

const shapes: Record<string, (count: number) => string[]> = {
  "written keys": count => [
    "const o = {",
    ...upTo(count, i => `k${i}: "./none${i}",`),
    "};",
    ...upTo(count, i => read(`o.k${i}`)),
  ],
  "written keys and one getter": count => [
    "const o = { get g() { return 1; },",
    ...upTo(count, i => `k${i}: "./none${i}",`),
    "};",
    ...upTo(count, i => read(`o.k${i}`)),
  ],
  "written keys and one computed key": count => [
    'const name = "c" + "d";',
    "const o = { [name]: 1,",
    ...upTo(count, i => `k${i}: "./none${i}",`),
    "};",
    ...upTo(count, i => read(`o.k${i}`)),
  ],
  "computed keys": count => [
    "const o = {",
    ...upTo(count, i => `["k" + ${i}]: "./none${i}",`),
    "};",
    ...upTo(count, i => read(`o.k${i}`)),
  ],
  "stores and reads in turns": count => [
    "const o = {};",
    ...upTo(2 * count, i => `o.k${i} = "./none${i}"; ${read(`o.k${i}`)}`),
  ],
  "one name in many objects": count => [
    ...upTo(count, i => `function f${i}(a) { a.path = "./none${i}"; ${read("a.path")} }`),
    ...upTo(count, i => `f${i}({ path: "./other${i}" });`),
  ],
  "a table of exports": count => [
    "const define = (to, from) => { for (const k in from) Object.defineProperty(to, k, { get: from[k], enumerable: true }); };",
    "const all = {}; define(all, {",
    ...upTo(count, i => `v${i}: () => v${i},`),
    "});",
    ...upTo(count, i => `var v${i} = "./none${i}";`),
    ...upTo(count, i => read(`all.v${i}`)),
  ],
};

// As TypeScript 4 is written, which took minutes: each `{}` was one more object to look into.
const namespaces: typeof shapes = {
  "a namespace in pieces": count => piecesOfNamespace(count, "ns || (ns = {})"),
  "an exported namespace in pieces": count => piecesOfNamespace(count, "ns || (exports.ns = ns = {})"),
  "an exported namespace in pieces, read off the exports": count =>
    piecesOfNamespace(count, "ns = exports.ns || (exports.ns = {})"),
  "a name that each piece fills where it is empty": count => piecesOfNamespace(count, "ns = ns || {}"),
};

function piecesOfNamespace(count: number, argument: string) {
  const pieces = count / 10;
  return upTo(pieces, i => {
    const functions = upTo(10, k => {
      const other = `f${i ? (i * 7 + k) % i : 0}_${(k + 3) % 10}`;
      return `function f${i}_${k}(x) { return x ? ns.${other}(x) : ns.c${i}; } ns.f${i}_${k} = f${i}_${k};`;
    });
    const load = `var fs = require("fs"); function load${i}(name) { return fs.readFileSync(ns.join(__dirname, ns.c${i}, name)); } ns.load${i} = load${i}; if (process.argv[9]) { load${i}(ns.c${i}); fs.existsSync(ns.f${i}_1(ns.c${Math.max(i - 1, 0)})); }`;
    return [
      "var ns; (function (ns) {",
      ...functions,
      `ns.c${i} = "c${i}";`,
      i ? "" : `ns.join = function (a, b, c) { return a + "/" + b + "/" + c; };`,
      i % (pieces / 5) ? "" : load,
      `})(${argument});`,
    ].join("\n");
  });
}

async function build(folder: string, lines: string[], count: number) {
  writeFileSync(join(folder, `${count}.cjs`), [...lines, 'console.log("done");', ""].join("\n"));
  await using built = Bun.spawn({
    cmd: [
      bunExe(),
      "build",
      "--compile",
      "--aot",
      `./${count}.cjs`,
      "--outfile",
      join(folder, count + (isWindows ? ".exe" : "")),
    ],
    cwd: folder,
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 90_000,
  });
  const [stderr, exitCode] = await Promise.all([built.stderr.text(), built.exited]);
  expect({ stderr: stderr.split("\n").filter(line => line.startsWith("error")), exitCode }).toEqual({
    stderr: [],
    exitCode: 0,
  });
  return Number(built.resourceUsage()!.cpuTime.user) / 1e6;
}

describe("a build of eight times as many reads of one object", () => {
  test.each(Object.keys({ ...shapes, ...namespaces }))(
    "%s",
    async name => {
      const lines = shapes[name] ?? namespaces[name];
      using dir = tempDir("aot-members-of-one-object", {});
      const isSlow = isASAN || isDebug;
      const count = isSlow || name in namespaces ? 1000 : 2000;
      const few = await build(String(dir), lines(count), count);
      const many = await build(String(dir), lines(8 * count), 8 * count);
      // Linear time is at most eight times as much. Reads take little next to the rest of a build; the pieces are functions to compile.
      const bound = name in namespaces ? 8 : isSlow ? 3 : 5;
      reads(name, many / few, bound, "times the processor seconds");
      expect(many / few).toBeLessThan(bound);
    },
    240_000,
  );
});
