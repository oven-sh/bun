import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cwd: string, cmd: string[], env = {}) {
  if (isASAN) cmd = ["setarch", "-R", ...cmd];
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return stdout;
}

const upTo = (count: number, text: (n: number) => string) =>
  Array.from({ length: count }, (_, n) => text(n)).join(", ");
const ofEachSize = (make: (size: number) => string) =>
  `const makers = [${upTo(14, size => `(n, s) => { let o; for (let k = 0; k < 2; k++) seen = o = ${make(size)}; return o; }`)}];
  const make = n => makers[n % 14](n, "s" + n);`;
const value = (n: number) => ["s", "n + 0.5", "[n]"][n % 3];
/** Each declares "make". */
const MAKERS = {
  "literals": ofEachSize(size => `{ ${upTo(size, n => `k${n}: ${value(n)}`)} }`),
  "arrays": ofEachSize(size => `[${upTo(size, value)}]`),
  "closures": `function make(n) {
    for (let k = 0; k < 2; k++) { const a = [n], b = "s" + k; seen = n % 3 ? () => [a, b] : function (c) { return [a, n]; }; }
    return seen;
  }`,
  "instances of classes": `class Pair { constructor(a, b) { this.a = a; this.b = b; } }
    class Triple extends Pair { c = [3]; }
    class Late { constructor(a) { if (a.endsWith("000")) Reflect.set(this, "first", 1); const b = [a]; this.a = a; this.b = b; } }
    class Shown { constructor(a) { if (a % 5 === 0) this.first = 1; this.a = a; this.b = a; } }
    function make(n) {
      if (n === 3e4) Object.defineProperty(Pair.prototype, "b", { set(b) { this.other = b; } });
      for (let k = 0; k < 2; k++) seen = [new Pair(n, "s" + n), new Triple([n], k), new Late("s" + n), new Shown(n)];
      return seen;
    }`,
  "an old instance that is filled right behind a new one": `class Blank {
      constructor(old, a) { old.a = a; }
    }
    const waiting = Array.from({ length: 499 }, () => new Blank({}, 0));
    function make(n) {
      for (let k = 0; k < 2; k++) waiting[(2 * n + k) % 499] = new Blank((seen = waiting[(2 * n + k) % 499]), [n]);
      return seen;
    }`,
  "instances of a function whose prototype changes": `function Pair(a, b) { this.a = a; this.b = b; }
    function make(n) {
      if (n % 1000 === 0) Pair.prototype = n % 7000 ? { inherited: n } : 7;
      for (let k = 0; k < 2; k++) seen = new Pair(n, "s" + n);
      return seen;
    }`,
  "results of a stretch": `class Point {
      constructor(x, y) { this.x = x; this.y = y; }
      swapped() { return new Point(this.y, this.x); }
    }
    function make(n) {
      const x = n > 3e4 && n % 11 === 0 ? "s" + n : n / 4;
      for (let k = 0; k < 2; k++) seen = new Point(x, k).swapped().swapped().swapped();
      return seen;
    }`,
};
const keeping = (source: string) => `let seen;
${source}
const kept = [];
let sum = 0;
for (let n = 0, count = process.argv[2] ? 2e4 : 6e4; n < count; n++) {
  const [o, old] = [make(n), kept[n % 5003]];
  if (n > 2e4 && n % 101 === 0) (o.more = [n]), o.push?.(1, 2, 3, 4, 5);
  kept[n % 5003] = o;
  const text = JSON.stringify([typeof old === "function" ? old() : old, old?.length, old?.inherited, old?.more]);
  for (let at = 0; at < text.length; at++) sum = (sum * 31 + text.charCodeAt(at)) | 0;
}
console.log(sum);`;

describe.concurrent.skipIf(!hasTier).each([
  ["without a profile", false],
  ["sealed, with a profile", true],
])("cells that are taken in line, %s", (_, isProfiled) => {
  test.each(Object.entries(MAKERS))("%s", async (_, source) => {
    using cwd = tempDir("bun-static-cells", { "main.mjs": keeping(source) });
    const build = async (without: string, env = {}, option = "--profile") => {
      const command = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", without];
      await run(cwd, isProfiled ? [...command, "--sealed", option, "profile"] : command, env);
      return Bun.hash(await Bun.file(`${cwd}/main`).bytes());
    };
    if (isProfiled) (await build("inference", {}, "--record"), await run(cwd, ["./main", "training"]));
    const expected = await run(cwd, [bunExe(), "main.mjs"]);
    await build("inference", { BUN_STATIC_VERIFY: "1", BUN_STATIC_AUDIT: "1" });
    expect(await run(cwd, ["./main"])).toBe(expected);
    // Stress hands out one cell at a time, so only the inspector sees this code.
    const inspected = (without: string) => build(without, { BUN_STATIC_VERIFY: "1", BUN_STATIC_INSPECT: "1" });
    expect(await inspected("inference,cells")).not.toBe(await inspected("inference"));
    for (const seed of ["0", "1", "2", "3"])
      expect(await run(cwd, ["./main"], { BUN_STATIC_INSPECT: seed })).toBe(expected);
  });
});
